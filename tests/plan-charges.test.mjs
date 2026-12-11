import { test } from "node:test";
import assert from "node:assert/strict";
import { planCharges, planProblem, planRow, blankPlan } from "../app/service-plans.ts";
import { billingPlan } from "../supabase/functions/_shared/billing-schedule.mjs";
import { planTotals } from "../supabase/functions/_shared/sales-math.mjs";

const wash = { ...blankPlan(), name: "House wash bi-annual", visits_per_year: 2, services: [{ name: "House wash", visits: [], price: 500 }] };

test("discount plan: 20% off a $500 wash done twice, billed monthly", () => {
  const c = planCharges({ ...wash, pricing: "discount", discount_percent: 20, billing_frequency: "monthly" });
  assert.equal(c.valueYear, 1000);
  assert.equal(c.recurring, 66.67); // $800 a year / 12
  assert.equal(c.setup, 400); // first cleaning at 20% off
  assert.equal(c.prepayMonths, 0);
});

test("discount plan: admin-set first charge and twice-a-year billing", () => {
  const c = planCharges({ ...wash, pricing: "discount", discount_percent: 20, first_charge: 350, billing_frequency: "semiannual" });
  assert.equal(c.recurring, 400);
  assert.equal(c.setup, 350);
});

test("CARE-style plans take months up front (monthly) or one period", () => {
  const monthly = planCharges({ ...wash, pricing: "flat", recurring_amount: 45, billing_frequency: "monthly" }, null, 3);
  assert.deepEqual([monthly.recurring, monthly.setup, monthly.prepayMonths], [45, 135, 3]);
  const quarterly = planCharges({ ...wash, pricing: "flat", recurring_amount: 120, billing_frequency: "quarterly" }, null, 3);
  assert.deepEqual([quarterly.recurring, quarterly.setup, quarterly.prepayMonths], [120, 120, 0]);
});

test("discount plans need a price on every service, and save prices", () => {
  assert.match(planProblem({ ...wash, pricing: "discount", services: [{ name: "House wash", visits: [] }] }), /one-time price/);
  const row = planRow({ ...wash, pricing: "discount", discount_percent: "20" }, "org");
  assert.equal(row.services[0].price, 500);
  assert.equal(row.discount_percent, 20);
  assert.equal(row.setup_amount, 0);
});

test("twice-a-year billing: Stripe every 6 months, starting the period after the first payment", () => {
  const p = billingPlan({ billing_frequency: "semiannual", recurring_amount: 400, setup_amount: 400, starts_on: "2027-03-01" }, "2027-03-01");
  assert.equal(p.cadence.interval_count, 6);
  assert.equal(p.firstRecurringOn, "2027-09-01");
  assert.equal(p.dueNowCents, 40000);
});

test("estimate math knows twice-a-year billing", () => {
  const t = planTotals({ kind: "plan", billing_frequency: "semiannual", price_override: 400, items: [{ name: "House wash", unit_price: 500, times_per_year: 2 }] });
  assert.equal(t.perYear, 2);
  assert.equal(t.planYear, 80000);
});

test("Chase's example: $500 wash twice a year, 20% off", () => {
  const plan = { ...wash, pricing: "discount", discount_percent: 20 };
  const by = (f) => planCharges({ ...plan, billing_frequency: f }).recurring;
  assert.deepEqual([by("monthly"), by("quarterly"), by("semiannual"), by("annual")], [66.67, 200, 400, 800]);
});

test("size plans use monthly tiers, billed any frequency", () => {
  const plan = { ...wash, pricing: "size", size_tiers: [{ min: 0, max: 1999, monthly: 180 }, { min: "2000", max: "", monthly: "200" }] };
  assert.equal(planCharges({ ...plan, billing_frequency: "monthly" }, 2300, 3).recurring, 200);
  assert.equal(planCharges({ ...plan, billing_frequency: "monthly" }, 2300, 3).setup, 600);
  assert.equal(planCharges({ ...plan, billing_frequency: "quarterly" }, 1500, 3).recurring, 540);
  assert.match(planProblem({ ...plan, size_tiers: [{ min: 0, max: 2000, monthly: 1 }, { min: 1500, max: null, monthly: 2 }] }), /overlap/);
  assert.deepEqual(planRow(plan, "o").size_tiers[1], { min: 2000, max: null, monthly: 200 });
});
