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
    "app/schedule-admin.tsx": ["visitChangeCopy(visit,", "visitChangeCopy(old,"],
    "app/defer-service-dialog.tsx": ["serviceMovedCopy("],
    "app/touchup-admin-card.tsx": ["alertMember("],
    "app/visit-report.ts": ["alertMember("],
    "app/admin-workspace.tsx": ["planStatusCopy(", "visitAddedCopy(", "alertMemberWhenSettled(", "Touch-up ${humanize(status)}"],
  };
  for (const [file, needles] of Object.entries(checks)) {
    const text = await source(file);
    for (const needle of needles) assert.ok(text.includes(needle), `${file} is missing ${needle}`);
  }
});
