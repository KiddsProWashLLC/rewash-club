import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SIZE_TIERS,
  DEFAULT_PLAN_SERVICES,
  withDefaultValues,
  tierFor,
  tierLabel,
  balanceCents,
  estimateProblem,
  estimateShownStatus,
  invoiceShownStatus,
  invoiceTotals,
  lineCents,
  oneTimeTotals,
  planSchedule,
  planTotals,
  quartersFor,
} from "../supabase/functions/_shared/sales-math.mjs";

test("a line is quantity times price, never below the minimum", () => {
  assert.equal(lineCents({ quantity: 20, unit_price: 6.5 }), 13000);
  assert.equal(lineCents({ quantity: 1000, unit_price: 0.1, minimum: 150 }), 15000);
  assert.equal(lineCents({ quantity: 3000, unit_price: 0.1, minimum: 150 }), 30000);
  assert.equal(lineCents({ unit_price: 99.99 }), 9999); // quantity defaults to 1
});

test("one-time totals: optional add-ons, discount and tax", () => {
  const option = {
    items: [
      { id: "a", name: "House wash", unit_price: 400, taxable: true },
      { id: "b", name: "Driveway", unit_price: 100, taxable: false },
      { id: "c", name: "Gutter brightening", unit_price: 80, optional: true, taxable: true },
    ],
    discount: 50,
  };
  const base = oneTimeTotals(option, 10);
  assert.equal(base.subtotal, 50000);
  assert.equal(base.discount, 5000);
  // taxable 400 less 4/5 of the $50 discount = 360, 10% = 36
  assert.equal(base.tax, 3600);
  assert.equal(base.total, 48600);
  const withAddOn = oneTimeTotals(option, 0, ["c"]);
  assert.equal(withAddOn.subtotal, 58000);
  assert.equal(withAddOn.total, 53000);
  assert.equal(oneTimeTotals({ items: [{ unit_price: 10 }], discount: 99 }).total, 0);
});

test("plan totals: yearly one-time cost vs plan price and savings", () => {
  const plan = {
    kind: "plan",
    billing_frequency: "monthly",
    plan_discount_percent: 25,
    items: [
      { id: "1", name: "House wash", unit_price: 400, times_per_year: 2 },
      { id: "2", name: "Windows", unit_price: 250, times_per_year: 4 },
    ],
  };
  const t = planTotals(plan);
  assert.equal(t.oneTimeYear, 180000);
  assert.equal(t.planYear, 135000);
  assert.equal(t.periodCents, 11250);
  assert.equal(t.savingsYear, 45000);
  assert.equal(t.visitsPerYear, 4);
  const fixed = planTotals({ ...plan, billing_frequency: "quarterly", price_override: 300 });
  assert.equal(fixed.planYear, 120000);
  assert.equal(fixed.savingsYear, 60000);
  // Default discount from settings when the option has none.
  assert.equal(planTotals({ items: plan.items }, { plan_discount_percent: 10 }).planYear, 162000);
  // Times a year is capped at 4 (one visit per quarter).
  assert.equal(planTotals({ items: [{ unit_price: 100, times_per_year: 12 }] }).oneTimeYear, 40000);
});

test("plan services are spread through the year", () => {
  assert.deepEqual(quartersFor(1), [1]);
  assert.deepEqual(quartersFor(2), [1, 3]);
  assert.deepEqual(quartersFor(4), [1, 2, 3, 4]);
  assert.deepEqual(
    planSchedule({ items: [{ name: "House wash", times_per_year: 2 }, { name: " Windows ", times_per_year: 4 }, { name: "" }] }),
    { "House wash": [1, 3], Windows: [1, 2, 3, 4] },
  );
});

test("estimate checks before sending", () => {
  assert.equal(estimateProblem({ options: [] }), "Choose a customer.");
  assert.equal(estimateProblem({ member_id: "m", options: [] }), "Add at least one option.");
  assert.equal(estimateProblem({ member_id: "m", options: [{ name: "", items: [] }] }), "Give option 1 a name.");
  assert.equal(estimateProblem({ member_id: "m", options: [{ name: "Basic", items: [] }] }), "Basic has no services.");
  assert.equal(
    estimateProblem({ member_id: "m", options: [{ name: "Basic", items: [{ name: "Wash", unit_price: 200 }] }] }),
    "",
  );
  assert.equal(
    estimateProblem({ member_id: "m", options: [{ name: "Plan", kind: "plan", items: [{ name: "Wash", unit_price: 0 }] }] }),
    "Plan needs a plan price above $0.",
  );
});

test("shown statuses: expired estimates and overdue invoices", () => {
  assert.equal(estimateShownStatus({ status: "sent", valid_until: "2026-01-01" }, "2026-02-01"), "expired");
  assert.equal(estimateShownStatus({ status: "approved", valid_until: "2026-01-01" }, "2026-02-01"), "approved");
  assert.equal(invoiceShownStatus({ status: "sent", due_date: "2026-01-01" }, "2026-01-02"), "overdue");
  assert.equal(invoiceShownStatus({ status: "paid", due_date: "2026-01-01" }, "2026-01-02"), "paid");
  assert.equal(balanceCents({ total: 100, amount_paid: 40.5 }), 5950);
  assert.equal(invoiceTotals([{ name: "Wash", unit_price: 100, taxable: true }], 7).total, 10700);
});

test("plan price by home size", () => {
  assert.equal(tierFor(1500, DEFAULT_SIZE_TIERS).monthly, 180);
  assert.equal(tierFor(1999, DEFAULT_SIZE_TIERS).monthly, 180);
  assert.equal(tierFor(2000, DEFAULT_SIZE_TIERS).monthly, 200);
  assert.equal(tierFor("3,000".replace(",", ""), DEFAULT_SIZE_TIERS).monthly, 240);
  assert.equal(tierFor(4499, DEFAULT_SIZE_TIERS).monthly, 280);
  assert.equal(tierFor(6000, DEFAULT_SIZE_TIERS).monthly, null); // quote needed
  assert.equal(tierFor("", DEFAULT_SIZE_TIERS), null);
  assert.equal(tierLabel(tierFor(1500, DEFAULT_SIZE_TIERS)), "Under 2,000 sq ft");
  assert.equal(tierLabel(tierFor(2100, DEFAULT_SIZE_TIERS)), "2,000–2,499 sq ft");
  assert.equal(tierLabel(tierFor(5000, DEFAULT_SIZE_TIERS)), "4,500 sq ft and up");
});

test("first payment of 3 months up front is part of the yearly price", () => {
  const t = planTotals({
    billing_frequency: "monthly",
    price_override: 180,
    prepay_months: 3,
    items: [{ name: "House wash", unit_price: 400, times_per_year: 4 }],
  });
  assert.equal(t.periodCents, 18000);
  assert.equal(t.firstPaymentCents, 54000); // $540
  assert.equal(t.planYear, 216000); // $2,160 for 4 cleanings
  assert.equal(t.savingsYear, 0); // one-time would cost less here, so no savings shown
  // Savings are not reduced by the prepayment.
  const big = planTotals({ price_override: 180, prepay_months: 3, items: [{ unit_price: 700, times_per_year: 4 }] });
  assert.equal(big.savingsYear, 280000 - 216000);
});

test("plan value from home size wins over service prices", () => {
  const t = planTotals({ kind: "plan", items: [{ name: "House washing", unit_price: 400, quantity: 1, unit: "each", times_per_year: 2 }], price_override: 200, value_year: 6276, prepay_months: 3 });
  assert.equal(t.valueFromSize, true);
  assert.equal(t.pricedYear, 80000);
  assert.equal(t.oneTimeYear, 627600);
  assert.equal(t.planYear, 240000);
  assert.equal(t.savingsYear, 387600);
  const noValue = planTotals({ kind: "plan", items: [], price_override: 200 });
  assert.equal(noValue.valueFromSize, false);
  assert.equal(noValue.savingsYear, 0);
});

test("old size charts get the standard one-time values", () => {
  const old = [{ min: 0, max: 1999, monthly: 190 }, { min: 2000, max: 2499, monthly: 210 }, { min: 2600, max: null, monthly: null }];
  const filled = withDefaultValues(old);
  assert.deepEqual(filled.map((t) => t.value), [5168, 6276, null]);
  assert.equal(tierFor(2100, filled).value, 6276);
  const custom = [{ min: 0, max: null, monthly: 100, value: null }];
  assert.equal(withDefaultValues(custom), custom);
  assert.equal(DEFAULT_PLAN_SERVICES.length, 11);
});
