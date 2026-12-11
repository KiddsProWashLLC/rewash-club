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

test("a 3-month first payment: monthly billing still starts the next month", () => {
  const plan = billingPlan(
    { starts_on: "2027-01-10", setup_amount: 540, recurring_amount: 180, billing_frequency: "monthly", prepaid_months: 3 },
    "2027-01-01",
  );
  assert.equal(plan.firstRecurringOn, "2027-02-10");
  assert.equal(plan.dueNowCents, 54000);
});

test("setup paid outside the app: nothing due now, monthly still starts one period after start", () => {
  const agreement = { starts_on: "2026-12-11", setup_amount: 840, recurring_amount: 280, billing_frequency: "monthly" };
  const plan = billingPlan(agreement, "2026-12-11", { setupPaid: true });
  assert.equal(plan.setupCents, 0);
  assert.equal(plan.planSetupCents, 84000);
  assert.equal(plan.setupPaid, true);
  assert.equal(plan.dueNowCents, 0);
  assert.equal(plan.firstRecurringOn, "2027-01-11");
  assert.equal(plan.recurringStartsNow, false);
  assert.equal(plan.chargesAnything, true);
  // Same date as when the app takes the first payment itself.
  assert.equal(billingPlan(agreement, "2026-12-11").firstRecurringOn, "2027-01-11");
  // Paid late: if the first month has already passed, monthly starts now.
  assert.equal(billingPlan(agreement, "2027-01-20", { setupPaid: true }).recurringStartsNow, true);
  // No setup amount: the flag changes nothing.
  assert.equal(billingPlan({ ...agreement, setup_amount: 0 }, "2026-12-11", { setupPaid: true }).setupPaid, false);
});
