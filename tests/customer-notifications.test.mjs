import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  CUSTOMER_EVENTS,
  DEFAULT_REMINDER_DAYS,
  customerSettings,
  easternHour,
  hourLabel,
  reminderDayLabel,
} from "../supabase/functions/_shared/customer-notifications.mjs";

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("no saved settings means every alert and the usual reminders", () => {
  const s = customerSettings(null);
  for (const event of CUSTOMER_EVENTS) assert.deepEqual(s.channels[event.key], { sms: true, email: true });
  assert.deepEqual(s.reminderDays, DEFAULT_REMINDER_DAYS);
  assert.equal(s.reminderHour, 8);
  assert.ok(s.reminderSms && s.reminderEmail);
});

test("saved choices are kept and bad values cleaned", () => {
  const s = customerSettings({
    event_channels: { service_changes: { sms: false, email: true }, plan_changes: { email: false } },
    reminder_days: [1, 7, 7, 99, -1, 0],
    reminder_sms: false,
    reminder_email: true,
    reminder_hour: 23,
  });
  assert.deepEqual(s.channels.service_changes, { sms: false, email: true });
  assert.deepEqual(s.channels.plan_changes, { sms: true, email: false });
  assert.deepEqual(s.channels.visit_changes, { sms: true, email: true });
  assert.deepEqual(s.reminderDays, [7, 1, 0]);
  assert.equal(s.reminderSms, false);
  assert.equal(s.reminderHour, 8);
  assert.deepEqual(customerSettings({ reminder_days: [] }).reminderDays, []);
});

test("labels and Eastern hour", () => {
  assert.equal(reminderDayLabel(0), "Morning of the visit");
  assert.equal(reminderDayLabel(1), "1 day before");
  assert.equal(reminderDayLabel(14), "14 days before");
  assert.equal(hourLabel(8), "8:00 AM ET");
  assert.equal(hourLabel(12), "12:00 PM ET");
  assert.equal(hourLabel(17), "5:00 PM ET");
  assert.equal(easternHour(new Date("2026-12-08T13:05:00Z")), 8);
  assert.equal(easternHour(new Date("2027-07-08T13:05:00Z")), 9);
});

test("every staff alert names its kind, and the server checks it", async () => {
  const keys = CUSTOMER_EVENTS.map((e) => e.key);
  for (const file of ["app/visits-admin.tsx", "app/schedule-admin.tsx", "app/admin-workspace.tsx", "app/touchup-admin-card.tsx", "app/visit-report.ts", "app/defer-service-dialog.tsx", "app/reschedule.tsx"]) {
    const text = await source(file);
    const calls = text.split("alertMember({").length - 1;
    const withEvent = text.match(/alertMember\(\{\s*event: ?/g) || [];
    assert.equal(withEvent.length, calls, `${file}: every alertMember call names an event`);
    const named = [...text.matchAll(/event: ?"([a-z_]+)"/g)].map((m) => m[1]).filter((k) => k !== "*");
    for (const key of named) assert.ok(keys.includes(key), `${file}: unknown event ${key}`);
  }
  assert.match(await source("supabase/functions/notify-member-change/index.ts"), /customerSettings\(settingsRow\)\.channels\[event\]/);
  assert.match(await source("supabase/functions/send-visit-status-email/index.ts"), /channels\.visit_progress/);
  const reminders = await source("supabase/functions/send-visit-reminders/index.ts");
  assert.match(reminders, /settings\.reminderDays\.includes\(days\)/);
  assert.match(reminders, /hourNow < settings\.reminderHour/);
  assert.match(reminders, /delivery\.sms_status === "sent"/);
});
