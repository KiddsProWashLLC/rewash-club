import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanDays,
  cleanSettings,
  describeDays,
  followupState,
  followupSummary,
  followupText,
  inSendWindow,
  localParts,
} from "../supabase/functions/_shared/followups.mjs";

const on = { estimates_enabled: true, invoices_enabled: true, estimate_days: [3, 7], invoice_days: [1, 7, 14] };
// Sent Dec 1 at 3 PM Eastern.
const estimate = { status: "sent", sent_at: "2026-12-01T20:00:00Z", valid_until: "2026-12-31", followup_count: 0 };
const invoice = { status: "sent", sent_at: "2026-12-01T20:00:00Z", due_date: "2026-12-08", total: 375, amount_paid: 0, followup_count: 0 };

test("days are whole, unique, sorted and capped", () => {
  assert.deepEqual(cleanDays([7, "3", 3, 0, -1, 500, 2.4]), [2, 3, 7]);
  assert.deepEqual(cleanDays("10, 2 5"), [2, 5, 10]);
  assert.deepEqual(cleanDays([1, 2, 3, 4, 5, 6, 7]), [1, 2, 3, 4, 5]);
  assert.deepEqual(cleanDays([]), []);
});

test("settings default to off with sensible timing", () => {
  const s = cleanSettings(null);
  assert.equal(s.estimates_enabled, false);
  assert.equal(s.invoices_enabled, false);
  assert.deepEqual(s.estimate_days, [3, 7]);
  assert.deepEqual(s.invoice_days, [1, 7, 14]);
  assert.equal(s.send_hour, 10);
  assert.equal(cleanSettings({ time_zone: "Not/AZone", send_hour: 23 }).time_zone, "America/New_York");
  assert.equal(cleanSettings({ send_hour: 23 }).send_hour, 10);
  assert.equal(cleanSettings({ estimate_channel: "pigeon" }).estimate_channel, "both");
});

test("estimate: nothing before day 3, then step 1, then step 2", () => {
  assert.deepEqual(followupState("estimate", estimate, on, "2026-12-03"), { active: true, done: 0, dueStep: null, nextOn: "2026-12-04", reason: null, steps: 2 });
  assert.equal(followupState("estimate", estimate, on, "2026-12-04").dueStep, 0);
  const after1 = { ...estimate, followup_count: 1 };
  assert.equal(followupState("estimate", after1, on, "2026-12-05").nextOn, "2026-12-08");
  assert.equal(followupState("estimate", after1, on, "2026-12-08").dueStep, 1);
  assert.equal(followupState("estimate", { ...estimate, followup_count: 2 }, on, "2026-12-20").reason, "finished");
});

test("viewed estimates still get follow-ups; answered ones never do", () => {
  assert.equal(followupState("estimate", { ...estimate, status: "viewed" }, on, "2026-12-04").dueStep, 0);
  assert.equal(followupState("estimate", { ...estimate, status: "approved" }, on, "2026-12-04").reason, "answered");
  assert.equal(followupState("estimate", { ...estimate, status: "declined" }, on, "2026-12-04").reason, "answered");
  assert.equal(followupState("estimate", { ...estimate, status: "draft", sent_at: null }, on, "2026-12-04").reason, "not_sent");
});

test("turned off, stopped by staff, or expired: nothing goes out", () => {
  assert.equal(followupState("estimate", estimate, { ...on, estimates_enabled: false }, "2026-12-04").reason, "off");
  assert.equal(followupState("estimate", { ...estimate, followups_paused: true }, on, "2026-12-04").reason, "paused");
  assert.equal(followupState("estimate", { ...estimate, valid_until: "2026-12-02" }, on, "2026-12-04").reason, "expired");
  // Next step would land after the good-until date.
  assert.equal(followupState("estimate", { ...estimate, valid_until: "2026-12-03" }, on, "2026-12-02").reason, "expired");
});

test("catching up sends only the latest due step", () => {
  const s = followupState("estimate", estimate, on, "2026-12-20");
  assert.equal(s.dueStep, 1);
  assert.equal(followupState("invoice", invoice, on, "2027-01-30").dueStep, 2);
});

test("invoice: counts from the due date and stops when paid", () => {
  assert.equal(followupState("invoice", invoice, on, "2026-12-08").nextOn, "2026-12-09");
  assert.equal(followupState("invoice", invoice, on, "2026-12-09").dueStep, 0);
  assert.equal(followupState("invoice", { ...invoice, amount_paid: 375 }, on, "2026-12-09").reason, "paid");
  assert.equal(followupState("invoice", { ...invoice, status: "paid" }, on, "2026-12-09").reason, "paid");
  assert.equal(followupState("invoice", { ...invoice, status: "void" }, on, "2026-12-09").reason, "paid");
  assert.equal(followupState("invoice", { ...invoice, due_date: null }, on, "2026-12-09").reason, "no_due_date");
  assert.equal(followupState("invoice", { ...invoice, amount_paid: 100 }, on, "2026-12-09").dueStep, 0);
});

test("estimate start day uses the company's time zone", () => {
  // 11 PM Eastern on Dec 1 is Dec 2 in UTC; the count starts Dec 1.
  const late = { ...estimate, sent_at: "2026-12-02T04:00:00Z" };
  assert.equal(followupState("estimate", late, on, "2026-12-04").dueStep, 0);
  assert.equal(localParts("2026-12-02T04:00:00Z", "America/New_York").day, "2026-12-01");
});

test("send window: from the send hour until 8 PM local", () => {
  // 3 PM UTC = 10 AM Eastern in December.
  assert.equal(inSendWindow({ send_hour: 10 }, new Date("2026-12-11T15:00:00Z")), true);
  assert.equal(inSendWindow({ send_hour: 10 }, new Date("2026-12-11T14:59:00Z")), false);
  assert.equal(inSendWindow({ send_hour: 10 }, new Date("2026-12-12T01:00:00Z")), false);
  assert.equal(inSendWindow({ send_hour: 9, time_zone: "America/Los_Angeles" }, new Date("2026-12-11T15:00:00Z")), false);
  assert.equal(inSendWindow({ send_hour: 9, time_zone: "America/Los_Angeles" }, new Date("2026-12-11T17:00:00Z")), true);
});

test("texts start with the company and carry the link", () => {
  const e = followupText("estimate", { company: "Kidds Pro Wash", firstName: "Sam", number: 1004, title: "House wash", url: "https://x/e" });
  assert.match(e, /^Kidds Pro Wash: Hi Sam, just checking in on your estimate #1004 for House wash\./);
  assert.match(e, /https:\/\/x\/e$/);
  const last = followupText("estimate", { company: "K", number: 1, title: "T", url: "u", last: true, validUntil: "December 31, 2026" });
  assert.match(last, /last reminder.*good until December 31, 2026/);
  const i = followupText("invoice", { company: "K", firstName: null, number: 2001, amount: "$375.00", dueOn: "December 8", url: "u" });
  assert.equal(i, "K: Hi there, a friendly reminder that invoice #2001 for $375.00 was due December 8. You can pay it here: u");
});

test("plain words for the screens", () => {
  assert.equal(describeDays([3, 7], "it's sent"), "2 follow-ups: 3 days and 7 days after it's sent.");
  assert.equal(describeDays([1], "the due date"), "1 follow-up: 1 day after the due date.");
  const s = followupState("estimate", { ...estimate, followup_count: 1 }, on, "2026-12-05");
  assert.equal(followupSummary("estimate", s), "1 follow-up sent. Next follow-up on 2026-12-08.");
  assert.match(followupSummary("invoice", followupState("invoice", invoice, { ...on, invoices_enabled: false }, "2026-12-09")), /are off/);
});
