import test from "node:test";
import assert from "node:assert/strict";
import {
  addMonths,
  billingPlan,
  billingStatusFromStripe,
  toCents,
} from "../supabase/functions/_shared/billing-schedule.mjs";

test("addMonths keeps the day or clamps to month end", () => {
  assert.equal(addMonths("2026-01-15", 1), "2026-02-15");
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2026-11-30", 3), "2027-02-28");
  assert.equal(addMonths("2026-03-10", 12), "2027-03-10");
});

test("toCents rounds and ignores bad values", () => {
  assert.equal(toCents("49.99"), 4999);
  assert.equal(toCents(0.1 + 0.2), 30);
  assert.equal(toCents(""), 0);
  assert.equal(toCents(-5), 0);
});

test("with a first payment, recurring starts one period after the plan start", () => {
  const plan = billingPlan(
    { setup_amount: 300, recurring_amount: 59, billing_frequency: "monthly", starts_on: "2027-01-10" },
    "2026-12-08",
  );
  assert.equal(plan.setupCents, 30000);
  assert.equal(plan.firstRecurringOn, "2027-02-10");
  assert.equal(plan.recurringStartsNow, false);
  assert.equal(plan.dueNowCents, 30000);
});

test("quarterly plans move a quarter", () => {
  const plan = billingPlan(
    { setup_amount: 300, recurring_amount: 150, billing_frequency: "quarterly", starts_on: "2026-12-08" },
    "2026-12-08",
  );
  assert.equal(plan.firstRecurringOn, "2027-03-08");
  assert.equal(plan.cadence.interval_count, 3);
});

test("no first payment and a past start date charges the recurring amount now", () => {
  const plan = billingPlan(
    { setup_amount: 0, recurring_amount: 59, billing_frequency: "monthly", starts_on: "2026-11-01" },
    "2026-12-08",
  );
  assert.equal(plan.recurringStartsNow, true);
  assert.equal(plan.firstRecurringOn, "2026-12-08");
  assert.equal(plan.dueNowCents, 5900);
});

test("a company-set billing start date wins", () => {
  const plan = billingPlan(
    { setup_amount: 300, recurring_amount: 59, billing_frequency: "monthly", starts_on: "2026-12-10", billing_starts_on: "2027-03-01" },
    "2026-12-08",
  );
  assert.equal(plan.firstRecurringOn, "2027-03-01");
});

test("no recurring amount means no recurring date", () => {
  const plan = billingPlan({ setup_amount: 100, recurring_amount: 0 }, "2026-12-08");
  assert.equal(plan.firstRecurringOn, null);
  assert.equal(plan.chargesAnything, true);
  assert.equal(billingPlan({}, "2026-12-08").chargesAnything, false);
});

test("Stripe statuses map to ReWash statuses", () => {
  assert.equal(billingStatusFromStripe("trialing"), "active");
  assert.equal(billingStatusFromStripe("past_due"), "past_due");
  assert.equal(billingStatusFromStripe("unpaid"), "past_due");
  assert.equal(billingStatusFromStripe("canceled"), "canceled");
});

test("3 months paid up front: monthly billing starts 3 months after the plan start", () => {
  const plan = billingPlan(
    { starts_on: "2027-01-10", setup_amount: 540, recurring_amount: 180, billing_frequency: "monthly", prepaid_months: 3 },
    "2027-01-01",
  );
  assert.equal(plan.firstRecurringOn, "2027-04-10");
  assert.equal(plan.dueNowCents, 54000);
});
