import { test } from "node:test";
import assert from "node:assert/strict";
import { agreementPlanColumns, planSnapshot } from "../supabase/functions/_shared/plan-schedule.mjs";
import { visitOrderQuarters } from "../app/plan-helpers.ts";

const biAnnual = {
  id: "p1",
  name: "House wash bi-annual",
  description: "x",
  visits_per_year: 2,
  timing: "spread",
  seasons: [],
  services: [{ name: "House wash", visits: [] }, { name: "Gutter clean", visits: [2] }],
  visit_names: ["Spring wash", "Fall wash"],
  pricing: "flat",
};

test("estimate approval builds a saved plan's agreement columns", () => {
  const snap = planSnapshot(biAnnual);
  assert.equal(snap.pricing, undefined, "snapshot keeps only the schedule parts");
  const cols = agreementPlanColumns(snap, "2027-02-15");
  assert.equal(cols.service_plan_id, "p1");
  assert.equal(cols.visit_spacing_months, 6);
  assert.deepEqual(cols.service_schedule["House wash"], [1, 3]);
  assert.deepEqual(cols.service_schedule["Gutter clean"], [3]);
  assert.deepEqual(cols.service_schedule._labels, ["Spring wash", "", "Fall wash", ""]);
});

test("seasons plans have no spacing", () => {
  const cols = agreementPlanColumns({ ...biAnnual, timing: "seasons", seasons: [2, 4] }, "2027-05-01");
  assert.equal(cols.visit_spacing_months, null);
  assert.deepEqual(cols.service_schedule["House wash"], [2, 4]);
});

test("visit order follows the start date and skips unused quarters", () => {
  assert.deepEqual(visitOrderQuarters({ a: [1, 3] }, "2027-08-01"), [3, 1]);
  assert.deepEqual(visitOrderQuarters({ a: [1, 2, 3, 4] }, "2027-04-01"), [2, 3, 4, 1]);
  assert.equal(visitOrderQuarters({ a: [2, 4] }, "").length, 2);
});
