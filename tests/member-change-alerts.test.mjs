import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  buildMemberChangeMessage,
  changeKey,
} from "../supabase/functions/_shared/member-change-message.mjs";
import {
  planStatusCopy,
  serviceAddedCopy,
  serviceMovedCopy,
  serviceRemovedCopy,
  touchupChangeCopy,
  visitChangeCopy,
  visitRemovedCopy,
} from "../app/member-change-copy.ts";

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const visit = {
  title: "Second Visit",
  scheduled_start: "2027-03-08T14:00:00Z",
  scheduled_end: "2027-03-08T16:00:00Z",
  status: "scheduled",
  technician_name: "Sam",
};

test("text message carries the company, change, link and opt-out", () => {
  const m = buildMemberChangeMessage({
    organizationName: "Kidd's ProWash",
    firstName: "Chris",
    title: "Your Second Visit has a new date",
    body: "New date: Mon, Mar 8, 2027, 9:00 AM ET.",
    portalUrl: "https://app.rewashclub.com/portal/kidds-prowash",
  });
  assert.equal(
    m.sms,
    "Kidd's ProWash: Your Second Visit has a new date. New date: Mon, Mar 8, 2027, 9:00 AM ET. Details: https://app.rewashclub.com/portal/kidds-prowash Reply STOP to opt out.",
  );
  assert.equal(m.subject, "Kidd's ProWash: Your Second Visit has a new date");
  assert.equal(m.greeting, "Hi Chris,");
});

test("one-time customers get no portal link in the text", () => {
  const m = buildMemberChangeMessage({
    organizationName: "Kidd's ProWash",
    firstName: "Jason",
    title: "Your House wash has a new date",
    body: "New date: Mon, Mar 8, 2027, 9:00 AM ET.",
  });
  assert.equal(
    m.sms,
    "Kidd's ProWash: Your House wash has a new date. New date: Mon, Mar 8, 2027, 9:00 AM ET. Reply STOP to opt out.",
  );
  assert.ok(!m.sms.includes("portal"));
});

test("the same change gets the same key, a different one does not", () => {
  assert.equal(changeKey("m1", "A", "B"), changeKey("m1", "A ", " B"));
  assert.notEqual(changeKey("m1", "A", "B"), changeKey("m1", "A", "C"));
  assert.notEqual(changeKey("m1", "A", "B"), changeKey("m2", "A", "B"));
});

test("visit date change names new and old date and the window", () => {
  const c = visitChangeCopy(visit, { ...visit, scheduled_start: "2027-03-15T13:00:00Z", scheduled_end: "2027-03-15T15:00:00Z" });
  assert.equal(c.title, "Your Second Visit has a new date");
  assert.match(c.body, /New date: Mon, Mar 15, 2027, 9:00 AM ET \(was Mon, Mar 8, 2027, 9:00 AM ET\)\. Arrival window: 9:00 AM to 11:00 AM\./);
});

test("first date, window, technician, status, cancel and unschedule", () => {
  assert.equal(visitChangeCopy({ ...visit, scheduled_start: null, status: "unscheduled" }, visit).title, "Your Second Visit is scheduled");
  assert.match(visitChangeCopy(visit, { ...visit, scheduled_end: "2027-03-08T17:00:00Z" }).body, /Arrival window: 9:00 AM to 12:00 PM/);
  assert.match(visitChangeCopy(visit, { ...visit, technician_name: "Alex" }).body, /Your technician: Alex\./);
  assert.equal(visitChangeCopy(visit, { ...visit, status: "confirmed" }).title, "Your Second Visit is confirmed");
  assert.equal(visitChangeCopy(visit, { ...visit, status: "cancelled" }).title, "Your Second Visit was cancelled");
  assert.equal(visitChangeCopy(visit, { ...visit, scheduled_start: null }).title, "Your Second Visit is being rescheduled");
});

test("saving without member-facing changes sends nothing", () => {
  assert.equal(visitChangeCopy(visit, { ...visit, technician_name: " Sam " }), null);
  assert.equal(visitChangeCopy(visit, { ...visit, scheduled_start: "2027-03-08T09:00:00-05:00" }), null);
});

test("service and plan changes", () => {
  const moved = serviceMovedCopy({ serviceName: "House washing", fromTitle: "Initial Visit", toTitle: "Second Visit", toStart: visit.scheduled_start, reason: "Rain." });
  assert.equal(moved.body, "We couldn't complete House washing during your Initial Visit. Reason: Rain. It's now on your Second Visit (Mon, Mar 8, 2027, 9:00 AM ET).");
  assert.match(serviceAddedCopy({ serviceName: "Gutters", visitTitle: "Second Visit", priceDeltaCents: 4500 }).body, /\+\$45\.00\. Approve or decline/);
  assert.equal(serviceAddedCopy({ serviceName: "Gutters", visitTitle: "Second Visit" }).title, "Gutters added to your Second Visit");
  assert.equal(serviceRemovedCopy({ serviceName: "Gutters", visitTitle: "Second Visit" }).title, "Gutters removed from your Second Visit");
  assert.match(visitRemovedCopy({ visitTitle: "Second Visit", start: visit.scheduled_start }).body, /^It had been scheduled for Mon, Mar 8/);
  assert.equal(planStatusCopy({ programName: "ReWash Club", status: "paused" }).title, "Your ReWash Club plan is paused");
  assert.equal(planStatusCopy({ programName: "ReWash Club", status: "invited" }), null);
});

test("every staff change point alerts the member", async () => {
  const checks = {
    "app/visits-admin.tsx": ["visitChangeCopy(original, draft)", "visitRemovedCopy(", "serviceAddedCopy(", "serviceRemovedCopy("],
    "app/schedule-admin.tsx": ["saveScheduleChange(", "visitChangeCopy(old,"],
    "app/reschedule.tsx": ["visitChangeCopy(row, after)", "touchupChangeCopy(row, after)", "alertMember("],
    "app/defer-service-dialog.tsx": ["serviceMovedCopy("],
    "app/touchup-admin-card.tsx": ["alertMember(", "touchupChangeCopy("],
    "app/visit-report.ts": ["alertMember("],
    "app/admin-workspace.tsx": ["planStatusCopy(", "visitAddedCopy(", "alertMemberWhenSettled(", "<TouchupAdminCard"],
  };
  for (const [file, needles] of Object.entries(checks)) {
    const text = await source(file);
    for (const needle of needles) assert.ok(text.includes(needle), `${file} is missing ${needle}`);
  }
});

const touchup = { issue_type: "Green algae", status: "approved", scheduled_start: null, scheduled_end: null, assigned_staff_name: null, member_note: null };

test("scheduling a touch-up tells the member the date, window and technician", () => {
  const c = touchupChangeCopy(touchup, {
    ...touchup,
    status: "scheduled",
    scheduled_start: "2027-03-08T14:00:00Z",
    scheduled_end: "2027-03-08T16:00:00Z",
    assigned_staff_name: "Sam",
  });
  assert.equal(c.title, "Your touch-up is scheduled");
  assert.equal(
    c.body,
    "Touch-up: Green algae. Date: Mon, Mar 8, 2027, 9:00 AM ET. Arrival window: 9:00 AM to 11:00 AM. Your technician: Sam.",
  );
});

test("moving a touch-up names the new and old time", () => {
  const booked = { ...touchup, status: "scheduled", scheduled_start: "2027-03-08T14:00:00Z", scheduled_end: "2027-03-08T16:00:00Z" };
  const c = touchupChangeCopy(booked, { ...booked, scheduled_start: "2027-03-09T18:00:00Z", scheduled_end: "2027-03-09T20:00:00Z" });
  assert.equal(c.title, "Your touch-up has a new time");
  assert.match(c.body, /Date: Tue, Mar 9, 2027, 1:00 PM ET \(was Mon, Mar 8, 2027, 9:00 AM ET\)\. Arrival window: 1:00 PM to 3:00 PM\./);
});

test("touch-up status, note and paid recommendation changes alert; no change does not", () => {
  assert.equal(touchupChangeCopy(touchup, { ...touchup }), null);
  assert.equal(touchupChangeCopy({ ...touchup, recommended_price: "45.00", status: "paid_service_recommended" }, { ...touchup, recommended_price: 45, status: "paid_service_recommended" }), null);
  assert.equal(touchupChangeCopy(touchup, { ...touchup, status: "completed" }).title, "Your touch-up is complete");
  assert.equal(touchupChangeCopy(touchup, { ...touchup, status: "on_the_way" }).title, "Your technician is on the way");
  const paid = touchupChangeCopy(touchup, { ...touchup, status: "paid_service_recommended", recommended_price: 120 });
  assert.equal(paid.body, "For your Green algae request, we recommend a paid service for $120.00.");
  const note = touchupChangeCopy(touchup, { ...touchup, member_note: "Bringing the soft-wash rig." });
  assert.equal(note.body, "Touch-up: Green algae. Note from your team: Bringing the soft-wash rig.");
  const cleared = touchupChangeCopy({ ...touchup, status: "scheduled", scheduled_start: "2027-03-08T14:00:00Z" }, { ...touchup, status: "approved" });
  assert.equal(cleared.title, "Your touch-up is being rescheduled");
});

test("the touch-up card schedules, alerts with the shared wording and handles the missing columns", async () => {
  const card = await source("app/touchup-admin-card.tsx");
  assert.match(card, /type="date"/);
  assert.match(card, /scheduled_start,\s*scheduled_end,/);
  assert.match(card, /touchupChangeCopy\(touchup/);
  assert.match(card, /20261212100000_touchup_scheduling\.sql/);
  const sql = await source("supabase/migrations/20261212100000_touchup_scheduling.sql");
  assert.match(sql, /add column if not exists scheduled_start timestamptz/);
});

test("staff can book a touch-up from a member's account and the member is told", async () => {
  const form = await source("app/new-touchup-form.tsx");
  assert.match(form, /from\("touchup_requests"\)\.insert\(row\)/);
  assert.match(form, /status: "scheduled"/);
  assert.match(form, /scheduled_start: careInputToIso/);
  assert.match(form, /alertMember\(\{\s*event: "touchup_updates"/);
  const page = await source("app/admin-workspace.tsx");
  assert.ok(page.includes("<NewTouchupForm"), "member page shows the new touch-up form");
  assert.ok(page.includes("Schedule touch-up"), "member header has a Schedule touch-up button");
  const c = touchupChangeCopy(
    { issue_type: "Spider webs", status: "approved" },
    { issue_type: "Spider webs", status: "scheduled", scheduled_start: "2027-03-08T14:00:00Z", scheduled_end: "2027-03-08T16:00:00Z", assigned_staff_name: "Sam", member_note: "Gate code 1234 on file." },
  );
  assert.equal(c.title, "Your touch-up is scheduled");
  assert.equal(
    c.body,
    "Touch-up: Spider webs. Date: Mon, Mar 8, 2027, 9:00 AM ET. Arrival window: 9:00 AM to 11:00 AM. Your technician: Sam. Note from your team: Gate code 1234 on file.",
  );
});

test("touch-ups run like jobs on Today and the Schedule", async () => {
  const field = await source("app/touchup-field.tsx");
  for (const step of ["On my way", "Start work", "Complete touch-up", "Finish touch-up", "Directions", "Undo last status"])
    assert.ok(field.includes(step), `touch-up actions include ${step}`);
  assert.match(field, /alertMember\(\{\s*event: "touchup_updates"/);
  assert.match(field, /error\.code === "23514"/);
  const today = await source("app/today-operations.tsx");
  assert.match(today, /from\("touchup_requests"\)/);
  assert.ok(today.includes("<TouchupFieldActions"));
  assert.match(today, /touchup_id: selected\.kind === "touchup"/);
  const schedule = await source("app/schedule-admin.tsx");
  assert.ok(schedule.includes("<TouchupFieldActions"));
  const sql = await source("supabase/migrations/20261227100000_touchup_field_statuses.sql");
  assert.match(sql, /'on_the_way', 'in_progress'/);
  const t = { issue_type: "Green algae", status: "scheduled", scheduled_start: "2027-03-08T14:00:00Z" };
  assert.equal(touchupChangeCopy(t, { ...t, status: "on_the_way" }).title, "Your technician is on the way");
  assert.equal(touchupChangeCopy(t, { ...t, status: "in_progress" }).title, "Work has started on your touch-up");
  assert.equal(touchupChangeCopy(t, { ...t, status: "completed" }).title, "Your touch-up is complete");
});
