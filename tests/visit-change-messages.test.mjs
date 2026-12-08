import { test } from "node:test";
import assert from "node:assert/strict";
import { buildVisitChangeMessage } from "../supabase/functions/_shared/visit-change-messages.mjs";

const base = {
  organizationName: "Kidd's ProWash",
  programName: "ReWash Club",
  firstName: "Chris",
  portalUrl: "https://app.rewashclub.com/portal/kidds-prowash",
  visitTitle: "Second Visit",
  visitStart: "2027-03-08T14:00:00Z",
};

test("moved service text names the service, reason and new visit date", () => {
  const m = buildVisitChangeMessage({
    ...base,
    kind: "service_moved",
    serviceName: "House washing",
    fromVisitTitle: "Initial Visit",
    reason: "Rain all afternoon.",
  });
  assert.match(m.sms, /^Kidd's ProWash: Hi Chris, we couldn't complete House washing during Initial Visit\. Reason: Rain all afternoon\. It has been moved to Second Visit \(Mon, Mar 8, 2027, 9:00 AM ET\)\./);
  assert.match(m.sms, /Reply STOP to opt out\.$/);
  assert.doesNotMatch(m.sms, /your explanation/);
  assert.match(m.body, /^Hi Chris, we couldn't/);
});

test("rescheduled visit text shows the new and old date", () => {
  const m = buildVisitChangeMessage({
    ...base,
    kind: "visit_rescheduled",
    previousStart: "2027-03-01T14:00:00Z",
  });
  assert.match(m.sms, /now scheduled for Mon, Mar 8, 2027, 9:00 AM ET \(was Mon, Mar 1, 2027, 9:00 AM ET\)/);
  assert.equal(m.subject, "Kidd's ProWash: your visit has a new date");
});

test("visit taken off the schedule says so", () => {
  const m = buildVisitChangeMessage({ ...base, kind: "visit_rescheduled", visitStart: null });
  assert.match(m.sms, /taken off the schedule/);
});
