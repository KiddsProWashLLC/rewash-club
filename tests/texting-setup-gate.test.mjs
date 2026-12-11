import test from "node:test";
import assert from "node:assert/strict";
import { crmAccess, forStripeMode, textingSetupAccess } from "../supabase/functions/_shared/crm-access.mjs";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const days = (n) => new Date(NOW + n * 86400000).toISOString();
const gate = (sub, livemode = true) => textingSetupAccess(crmAccess(forStripeMode(sub, livemode), NOW));

test("free trial without a card can't buy a number or register", () => {
  const g = gate({ status: "trialing", trial_ends_at: days(10) });
  assert.deepEqual([g.ok, g.reason], [false, "trial"]);
  assert.match(g.message, /paid plan/);
});

test("free trial with a card on file still can't (they could cancel before paying)", () => {
  const g = gate({ status: "trialing", trial_ends_at: days(10), stripe_subscription_id: "sub_1", livemode: true });
  assert.deepEqual([g.ok, g.reason], [false, "trial"]);
  assert.match(g.message, /free trial ends/);
});

test("paying and comped companies can set up texting", () => {
  assert.equal(gate({ status: "active", stripe_subscription_id: "sub_1", livemode: true }).ok, true);
  assert.equal(gate({ exempt: true, status: "trialing", trial_ends_at: days(-50) }).ok, true);
  assert.equal(gate({ status: "active", stripe_subscription_id: "sub_1", livemode: true, cancel_at_period_end: true }).ok, true);
});

test("failed payment, ended trial and cancelled are refused", () => {
  assert.equal(gate({ status: "past_due", stripe_subscription_id: "s", livemode: true, past_due_since: days(-1) }).reason, "payment_failed");
  assert.equal(gate({ status: "trialing", trial_ends_at: days(-1) }).reason, "no_plan");
  assert.equal(gate({ status: "canceled", stripe_subscription_id: "s", livemode: true, trial_ends_at: days(-40) }).ok, false);
});

test("a plan from the other Stripe mode doesn't count as paid", () => {
  const g = gate({ status: "active", stripe_subscription_id: "sub_test", livemode: false, trial_ends_at: days(-3) }, true);
  assert.equal(g.ok, false);
});

test("no billing record (before the billing SQL) never blocks", () => {
  assert.equal(textingSetupAccess(crmAccess(null, NOW)).ok, true);
});
