import assert from "node:assert/strict";
import test from "node:test";
import { cardFeeCents, cardFeePercent, invoiceCardFeePercent } from "../supabase/functions/_shared/sales-math.mjs";

test("card fee percent is capped at 3% and defaults to off", () => {
  assert.equal(cardFeePercent(null), 0);
  assert.equal(cardFeePercent({ card_fee_percent: 3 }), 3);
  assert.equal(cardFeePercent({ card_fee_percent: 5 }), 3);
  assert.equal(cardFeePercent({ card_fee_percent: -1 }), 0);
  assert.equal(cardFeePercent({ card_fee_percent: "2.5" }), 2.5);
});

test("plan members never pay the card fee; one-time customers do", () => {
  const s = { card_fee_percent: 3 };
  assert.equal(invoiceCardFeePercent(s, {}, { customer_type: "one_time" }), 3);
  assert.equal(invoiceCardFeePercent(s, {}, { customer_type: "member" }), 0);
  assert.equal(invoiceCardFeePercent(s, {}, {}), 0);
  assert.equal(invoiceCardFeePercent(s, { agreement_id: "a" }, { customer_type: "one_time" }), 0);
  assert.equal(invoiceCardFeePercent({ card_fee_percent: 0 }, {}, { customer_type: "one_time" }), 0);
});

test("card fee cents", () => {
  assert.equal(cardFeeCents(28000, 3), 840);
  assert.equal(cardFeeCents(37500, 3), 1125);
  assert.equal(cardFeeCents(10001, 2.9), 290);
  assert.equal(cardFeeCents(10000, 0), 0);
  assert.equal(cardFeeCents(10000, 10), 300);
});
