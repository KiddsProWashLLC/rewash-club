import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  agreementTimeline,
  cycleMonths,
  EDITABLE_AGREEMENT,
  newPlanProblem,
  servicesByVisit,
} from "../app/plan-helpers.ts";

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const newCustomer = {
  mode: "new",
  first_name: "Dana",
  last_name: "Lee",
  email: "dana@example.com",
  phone: "",
  address: "12 Oak St",
  city: "Dacula",
  state: "GA",
  zip: "30019",
  title: "Home Care Plan",
  recurring_amount: "199",
  setup_amount: "",
};

test("new plan form accepts a complete new customer", () => {
  assert.equal(newPlanProblem(newCustomer), null);
});

test("new plan form names the first missing piece", () => {
  assert.match(newPlanProblem({ ...newCustomer, last_name: " " }), /first and last name/);
  assert.match(newPlanProblem({ ...newCustomer, email: "dana@" }), /valid email/);
  assert.match(newPlanProblem({ ...newCustomer, phone: "555-12" }), /10-digit/);
  assert.match(newPlanProblem({ ...newCustomer, zip: "" }), /property address/);
  assert.match(newPlanProblem({ ...newCustomer, recurring_amount: "0" }), /recurring price/);
  assert.match(newPlanProblem({ ...newCustomer, setup_amount: "-5" }), /negative/);
  assert.match(newPlanProblem({ mode: "existing", title: "Plan", recurring_amount: 10 }), /Choose the customer/);
  assert.equal(newPlanProblem({ mode: "existing", member_id: "m1", title: "Plan", recurring_amount: 10 }), null);
});

test("timeline merges events with the agreement's own dates, newest first", () => {
  const timeline = agreementTimeline(
    {
      created_at: "2026-12-01T10:00:00Z",
      sent_at: "2026-12-01T11:00:00Z",
      viewed_at: "2026-12-02T09:00:00Z",
      accepted_at: "2026-12-03T09:00:00Z",
      accepted_by_name: "Dana Lee",
    },
    [
      { event_type: "created", created_at: "2026-12-01T10:00:00Z" },
      { event_type: "sent", created_at: "2026-12-01T11:00:01Z", note: "Email accepted" },
      { event_type: "email_failed", created_at: "2026-12-01T10:30:00Z", note: "Bad address" },
    ],
  );
  assert.deepEqual(
    timeline.map((e) => e.label),
    ["Signed", "Customer opened it", "Sent to customer", "Email failed", "Draft created"],
  );
  assert.equal(timeline[0].detail, "Signed by Dana Lee");
  assert.equal(timeline.find((e) => e.label === "Email failed").tone, "bad");
});

test("timeline still works when the event log cannot be read", () => {
  const timeline = agreementTimeline({ created_at: "2026-12-01T10:00:00Z", sent_at: "2026-12-02T10:00:00Z" });
  assert.deepEqual(timeline.map((e) => e.label), ["Sent to customer", "Draft created"]);
});

test("visit months follow the start date every three months", () => {
  assert.deepEqual(cycleMonths("2026-11-15"), { 1: "November", 2: "February", 3: "May", 4: "August" });
  assert.equal(cycleMonths("")["1"], "Start month");
});

test("services are grouped by visit and labels are ignored", () => {
  assert.deepEqual(servicesByVisit({ "House wash": [1, 3], Gutters: [2], _labels: ["A", "B"] }), {
    1: ["House wash"],
    2: ["Gutters"],
    3: ["House wash"],
    4: [],
  });
});

test("signed and declined agreements cannot be edited", () => {
  assert.ok(EDITABLE_AGREEMENT.includes("draft"));
  assert.ok(EDITABLE_AGREEMENT.includes("viewed"));
  assert.ok(!EDITABLE_AGREEMENT.includes("accepted"));
  assert.ok(!EDITABLE_AGREEMENT.includes("declined"));
});

test("link delivery returns before any email or text is sent", async () => {
  const fn = await source("supabase/functions/send-agreement-email/index.ts");
  const linkBranch = fn.indexOf('body.delivery === "link"');
  assert.ok(linkBranch > 0);
  assert.ok(linkBranch < fn.indexOf("api.resend.com"));
  assert.ok(linkBranch < fn.indexOf("sendTransactionalSms("));
});

test("an agreement is only marked sent after the email succeeds", async () => {
  const actions = await source("app/agreement-actions.ts");
  const body = actions.slice(actions.indexOf("export async function emailAgreement"), actions.indexOf("export async function agreementLink"));
  assert.ok(body.indexOf('invoke("send-agreement-email"') < body.indexOf("markSent(agreement)"));
});
