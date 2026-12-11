import assert from "node:assert/strict";
import test from "node:test";
import {
  cardFeeCents,
  cleanDeposit,
  defaultDeposit,
  depositCents,
  depositLabel,
  depositOwedCents,
} from "../supabase/functions/_shared/sales-math.mjs";

test("no deposit unless one is set", () => {
  assert.equal(depositCents(null, 37500), 0);
  assert.equal(depositCents({ deposit_type: "none", deposit_value: 25 }, 37500), 0);
  assert.equal(depositCents({ deposit_type: "percent", deposit_value: 0 }, 37500), 0);
  assert.equal(depositCents({ deposit_type: "bogus", deposit_value: 25 }, 37500), 0);
  assert.equal(depositLabel({}), "");
});

test("percent deposit is a share of the total, rounded to the cent", () => {
  assert.equal(depositCents({ deposit_type: "percent", deposit_value: 25 }, 37500), 9375);
  assert.equal(depositCents({ deposit_type: "percent", deposit_value: 33 }, 10001), 3300);
  assert.equal(depositCents({ deposit_type: "percent", deposit_value: 150 }, 20000), 20000);
  assert.equal(depositLabel({ deposit_type: "percent", deposit_value: 25 }), "25%");
});

test("fixed deposit never exceeds the total", () => {
  assert.equal(depositCents({ deposit_type: "fixed", deposit_value: 100 }, 37500), 10000);
  assert.equal(depositCents({ deposit_type: "fixed", deposit_value: 500 }, 37500), 37500);
  assert.equal(depositCents({ deposit_type: "fixed", deposit_value: "99.999" }, 37500), 10000);
  assert.equal(depositLabel({ deposit_type: "fixed", deposit_value: 100 }), "$100");
  assert.equal(depositLabel({ deposit_type: "fixed", deposit_value: 12.5 }), "$12.50");
});

test("nothing to deposit on a $0 option", () => {
  assert.equal(depositCents({ deposit_type: "percent", deposit_value: 25 }, 0), 0);
  assert.equal(depositCents({ deposit_type: "fixed", deposit_value: 50 }, 0), 0);
});

test("company default and cleaning", () => {
  assert.deepEqual(defaultDeposit({ deposit_percent: 25 }), { deposit_type: "percent", deposit_value: 25 });
  assert.deepEqual(defaultDeposit({}), { deposit_type: "none", deposit_value: 0 });
  assert.deepEqual(cleanDeposit({ deposit_type: "fixed", deposit_value: -5 }), { deposit_type: "none", deposit_value: 0 });
});

test("deposit still owed on a job", () => {
  assert.equal(depositOwedCents({ deposit_due: 93.75, deposit_paid: 0 }), 9375);
  assert.equal(depositOwedCents({ deposit_due: 93.75, deposit_paid: 93.75 }), 0);
  assert.equal(depositOwedCents({ deposit_due: 50, deposit_paid: 60 }), 0);
  assert.equal(depositOwedCents({}), 0);
});

test("card fee on a one-time deposit uses the same rule", () => {
  assert.equal(cardFeeCents(9375, 3), 281);
});
