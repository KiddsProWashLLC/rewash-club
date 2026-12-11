import test from "node:test";
import assert from "node:assert/strict";
import {
  automationProblem, branchPath, cleanStep, cleanTrigger, countSteps, describeTrigger, evaluateCondition, fillTemplate,
  finalText, findPath, leadFromFacebook, leadFromWebhook, leadProblem, nextPath, nextTextTime, localParts, stepAt,
  stopReason, templates, waitMinutes,
} from "../supabase/functions/_shared/automations.mjs";

const tree = [
  { id: "a", type: "send_text", body: "hi" },
  { id: "b", type: "if", condition: "replied", yes: [{ id: "y1", type: "stop" }], no: [{ id: "n1", type: "wait", amount: 1, unit: "days" }, { id: "n2", type: "if", condition: "has_email", yes: [{ id: "ny", type: "send_email" }], no: [] }] },
  { id: "c", type: "notify_team" },
];

test("walks the step tree in order, out of branches and nested ifs", () => {
  assert.deepEqual(nextPath(tree, [0]), [1]);
  assert.deepEqual(branchPath(tree, [1], "yes"), [1, "yes", 0]);
  assert.deepEqual(nextPath(tree, [1, "yes", 0]), [2]);
  assert.deepEqual(nextPath(tree, [1, "no", 0]), [1, "no", 1]);
  assert.deepEqual(branchPath(tree, [1, "no", 1], "no"), [2], "empty branch skips past the if");
  assert.deepEqual(nextPath(tree, [1, "no", 1, "yes", 0]), [2]);
  assert.equal(nextPath(tree, [2]), null);
  assert.equal(stepAt(tree, [1, "no", 1, "yes", 0]).id, "ny");
  assert.deepEqual(findPath(tree, "n2"), [1, "no", 1]);
  assert.equal(findPath(tree, "gone"), null);
  assert.equal(countSteps(tree), 7);
});

test("cleans steps and triggers", () => {
  const s = cleanStep({ type: "wait", amount: "5000", unit: "days", junk: 1 });
  assert.equal(s.amount, 90);
  assert.equal(s.junk, undefined);
  assert.equal(waitMinutes({ amount: 2, unit: "hours" }), 120);
  assert.equal(cleanStep({ type: "nope" }).type, "stop");
  assert.deepEqual(cleanTrigger("lead_created", { sources: ["facebook", "bad"] }), { trigger_type: "lead_created", trigger_config: { sources: ["facebook"] } });
  assert.equal(describeTrigger("lead_created", { sources: ["facebook"] }), "New lead from Facebook");
});

test("problems block turning on a broken automation", () => {
  assert.match(automationProblem({ name: "", steps: [] }), /name/);
  assert.match(automationProblem({ name: "x", trigger_type: "lead_created", steps: [] }), /step/);
  assert.match(automationProblem({ name: "x", trigger_type: "lead_created", steps: [{ type: "send_text", body: "see bit.ly/abc" }] }), /bit\.ly/);
  assert.equal(automationProblem({ name: "x", trigger_type: "lead_created", steps: [{ type: "send_text", body: "hi" }] }), "");
  for (const t of templates("Kidds")) assert.equal(automationProblem(t), "", t.key);
});

test("fills merge fields and adds the company and STOP line", () => {
  assert.equal(fillTemplate("Hi {first_name}, about your {services}.", { first_name: "", services: ["House wash", "Roof"] }), "Hi there, about your House wash, Roof.");
  assert.equal(fillTemplate("Hi {first_name} {nothing}!", { first_name: "Sam" }), "Hi Sam!");
  assert.equal(finalText("Hi Sam", "Kidds"), "Kidds: Hi Sam Reply STOP to opt out.");
  assert.equal(finalText("Kidds here, hi. Reply STOP to stop", "Kidds"), "Kidds here, hi. Reply STOP to stop");
});

test("texts wait for 8 AM to 8 PM company time", () => {
  const z = "America/New_York";
  const noon = new Date("2026-12-11T17:00:00Z"); // noon Eastern
  assert.equal(nextTextTime(noon, z).getTime(), noon.getTime());
  const late = new Date("2026-12-12T02:30:00Z"); // 9:30 PM Eastern
  const next = nextTextTime(late, z);
  assert.equal(localParts(next, z).hour, 8);
  assert.equal(localParts(next, z).day, "2026-12-12");
  const early = new Date("2026-12-11T10:15:00Z"); // 5:15 AM Eastern
  assert.equal(localParts(nextTextTime(early, z), z).hour, 8);
  assert.equal(localParts(nextTextTime(early, z), z).day, "2026-12-11");
});

test("conditions and stop rules", () => {
  assert.equal(evaluateCondition({ condition: "has_tag", value: "vip" }, { tags: ["VIP"] }), true);
  assert.equal(evaluateCondition({ condition: "stage_is", value: "won" }, { stage: "quoted" }), false);
  assert.equal(evaluateCondition({ condition: "replied" }, { replied: true }), true);
  assert.equal(stopReason({ stop_on_reply: true }, { replied: true }), "replied");
  assert.equal(stopReason({ stop_on_reply: false }, { replied: true }), "");
  assert.equal(stopReason({ stop_when_booked: true }, { stage: "won" }), "booked");
  assert.equal(stopReason({ stop_when_booked: true, trigger_type: "estimate_sent" }, { estimateStatus: "approved" }), "booked");
});

test("reads Facebook lead fields and the consent box", () => {
  const lead = leadFromFacebook({
    field_data: [
      { name: "full_name", values: ["Jane Q Doe"] },
      { name: "email", values: ["JANE@x.com"] },
      { name: "phone_number", values: ["+15551234567"] },
      { name: "zip_code", values: ["29601"] },
      { name: "what_needs_cleaning?", values: ["Driveway"] },
    ],
    custom_disclaimer_responses: [{ checkbox_key: "texts", is_checked: "1" }],
  });
  assert.equal(lead.first_name, "Jane");
  assert.equal(lead.last_name, "Q Doe");
  assert.equal(lead.email, "jane@x.com");
  assert.equal(lead.postal_code, "29601");
  assert.equal(lead.sms_consent, true);
  assert.match(lead.message, /What needs cleaning: Driveway/);
  assert.equal(leadFromFacebook({ field_data: [{ name: "full_name", values: ["A B"] }] }).sms_consent, false);
});

test("reads website/Zapier posts", () => {
  const lead = leadFromWebhook({ name: "Bo Smith", phone: "555-111-2222", services: "Roof, Gutters", sms_consent: "yes", source: "Google" });
  assert.equal(lead.first_name, "Bo");
  assert.deepEqual(lead.services, ["Roof", "Gutters"]);
  assert.equal(lead.sms_consent, true);
  assert.equal(leadProblem(lead), "");
  assert.match(leadProblem({ first_name: "x" }), /phone|email/);
});
