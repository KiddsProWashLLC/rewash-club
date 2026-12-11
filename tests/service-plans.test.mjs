import { test } from "node:test";
import assert from "node:assert/strict";
import { agreementFromPlan, blankPlan, howOften, planPrice, planProblem, planSchedule, visitQuarters } from "../app/service-plans.ts";

const plan = (over = {}) => ({ ...blankPlan(), name: "House wash", recurring_amount: 40, services: [{ name: "House wash", visits: [] }], ...over });

test("spread plans space visits from the start date", () => {
  assert.deepEqual(visitQuarters(plan({ visits_per_year: 2 }), "2027-02-15"), [1, 3]);
  assert.deepEqual(visitQuarters(plan({ visits_per_year: 2 }), "2027-11-01"), [4, 2]);
  assert.deepEqual(visitQuarters(plan({ visits_per_year: 3 }), "2027-01-10"), [1, 2, 3]);
  assert.deepEqual(visitQuarters(plan({ visits_per_year: 1 }), "2027-08-01"), [3]);
  assert.deepEqual(visitQuarters(plan({ visits_per_year: 4 }), "2027-05-01"), [2, 3, 4, 1]);
});

test("season plans use the chosen seasons, starting from the next one", () => {
  const p = plan({ timing: "seasons", seasons: [2, 4] });
  assert.deepEqual(visitQuarters(p, "2027-02-15"), [2, 4]);
  assert.deepEqual(visitQuarters(p, "2027-08-01"), [4, 2]);
});

test("schedule maps each service to the quarters of its visits", () => {
  const p = plan({
    visits_per_year: 2,
    services: [{ name: "House wash", visits: [] }, { name: "Gutters", visits: [2] }],
    visit_names: ["Spring wash", ""],
  });
  assert.deepEqual(planSchedule(p, "2027-04-01"), {
    "House wash": [2, 4],
    Gutters: [4],
    _labels: ["", "Spring wash", "", "Visit 2"],
  });
  const a = agreementFromPlan({ ...p, id: "p1" }, "2027-04-01");
  assert.equal(a.service_plan_id, "p1");
  assert.equal(a.visit_spacing_months, 6);
  assert.equal(agreementFromPlan({ ...p, timing: "seasons", seasons: [2, 4] }, "2027-04-01").visit_spacing_months, null);
});

test("prices: flat, or by home size with quotes for big homes", () => {
  assert.equal(planPrice(plan()), 40);
  const sized = plan({ pricing: "size", size_tiers: [{ min: 0, max: 2499, monthly: 30 }, { min: 2500, max: null, monthly: null }] });
  assert.equal(planPrice(sized, 1800), 30);
  assert.equal(planPrice(sized, 3000), null);
  assert.equal(planPrice(sized, null), null);
});

test("problems are caught before saving", () => {
  assert.equal(planProblem(plan()), null);
  assert.match(planProblem(plan({ name: " " })), /name/);
  assert.match(planProblem(plan({ timing: "seasons", seasons: [2] })), /Pick 2 seasons/);
  assert.match(planProblem(plan({ services: [{ name: "Wash", visits: [1] }] })), /Visit 2 has no services/);
  assert.match(planProblem(plan({ recurring_amount: "" })), /price/);
  assert.equal(howOften(plan()), "Twice a year, every 6 months");
  assert.equal(howOften(plan({ timing: "seasons", seasons: [4, 2] })), "Twice a year · Apr–Jun, Oct–Dec");
});
