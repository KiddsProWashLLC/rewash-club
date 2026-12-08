import test from "node:test";
import assert from "node:assert/strict";
import { checkoutTrialEnd, crmAccess, storedStatus } from "../supabase/functions/_shared/crm-access.mjs";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const days = (n) => new Date(NOW + n * 86400000).toISOString();

test("no record never locks anyone out", () => {
  assert.equal(crmAccess(null, NOW).locked, false);
});

test("exempt companies always have full access", () => {
  const a = crmAccess({ exempt: true, status: "canceled", trial_ends_at: days(-90) }, NOW);
  assert.equal(a.state, "exempt");
  assert.equal(a.locked, false);
});

test("trial without a card counts down, then locks", () => {
  const during = crmAccess({ status: "trialing", trial_ends_at: days(12.5) }, NOW);
  assert.deepEqual([during.state, during.days_left, during.reason], ["trial", 13, "trial_no_card"]);
  const after = crmAccess({ status: "trialing", trial_ends_at: days(-1) }, NOW);
  assert.deepEqual([after.state, after.locked, after.reason], ["locked", true, "trial_ended"]);
});

test("trial with a card on file", () => {
  const a = crmAccess({ status: "trialing", stripe_subscription_id: "sub_1", trial_ends_at: days(5) }, NOW);
  assert.deepEqual([a.state, a.reason, a.has_plan], ["trial", "trial_with_card", true]);
});

test("paying companies are active, including when cancelling at period end", () => {
  assert.equal(crmAccess({ status: "active", stripe_subscription_id: "sub_1" }, NOW).state, "active");
  assert.equal(crmAccess({ status: "active", stripe_subscription_id: "sub_1", cancel_at_period_end: true }, NOW).reason, "canceling");
});

test("failed payment gets a 7 day grace period, then locks", () => {
  const grace = crmAccess({ status: "past_due", stripe_subscription_id: "sub_1", past_due_since: days(-2) }, NOW);
  assert.deepEqual([grace.state, grace.locked, grace.days_left], ["grace", false, 5]);
  const locked = crmAccess({ status: "past_due", stripe_subscription_id: "sub_1", past_due_since: days(-8) }, NOW);
  assert.equal(locked.locked, true);
  assert.equal(crmAccess({ status: "unpaid", stripe_subscription_id: "sub_1" }, NOW).locked, true);
});

test("cancelled plan locks unless the free trial is still running", () => {
  const ended = crmAccess({ status: "canceled", stripe_subscription_id: "sub_1", trial_ends_at: days(-30) }, NOW);
  assert.deepEqual([ended.locked, ended.reason], [true, "canceled"]);
  const early = crmAccess({ status: "canceled", stripe_subscription_id: "sub_1", trial_ends_at: days(10) }, NOW);
  assert.deepEqual([early.state, early.locked], ["trial", false]);
});

test("Stripe statuses map to stored ones", () => {
  assert.equal(storedStatus("incomplete_expired"), "canceled");
  assert.equal(storedStatus("trialing"), "trialing");
  assert.equal(storedStatus("weird"), "incomplete");
});

test("checkout keeps the remaining trial only when Stripe allows it", () => {
  assert.equal(checkoutTrialEnd(days(10), NOW), Math.floor(Date.parse(days(10)) / 1000));
  assert.equal(checkoutTrialEnd(days(1), NOW), null);
  assert.equal(checkoutTrialEnd(days(-3), NOW), null);
  assert.equal(checkoutTrialEnd(null, NOW), null);
});
