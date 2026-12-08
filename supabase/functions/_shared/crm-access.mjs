// What a company can do in ReWash Club based on its CRM subscription.
// Shared by the edge functions, the admin app and the tests (plain JS, no deps).
//
// States:
//   exempt  platform company or comped by the owner: always full access
//   trial   inside the 21-day free trial (with or without a card on file)
//   active  paying
//   grace   a payment failed; full access for GRACE_DAYS while Stripe retries
//   locked  trial over with no plan, or unpaid past the grace period, or cancelled
//
// A locked company's admin can only open Settings > Billing. Its member portal
// keeps working so the company's own customers are never affected.

export const TRIAL_DAYS = 21;
export const GRACE_DAYS = 7;
const DAY = 86400000;

const ms = (value) => {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
};
const daysLeft = (until, now) => Math.max(0, Math.ceil((until - now) / DAY));

/** Map a Stripe subscription status to the one we store. */
export function storedStatus(stripeStatus) {
  switch (stripeStatus) {
    case "trialing":
    case "active":
    case "past_due":
    case "unpaid":
    case "paused":
    case "incomplete":
      return stripeStatus;
    case "incomplete_expired":
    case "canceled":
      return "canceled";
    default:
      return "incomplete";
  }
}

/**
 * @param {null | {exempt?: boolean, status?: string, trial_ends_at?: string|null,
 *   stripe_subscription_id?: string|null, past_due_since?: string|null,
 *   current_period_end?: string|null, cancel_at_period_end?: boolean}} sub
 * @param {number} [now]
 */
export function crmAccess(sub, now = Date.now()) {
  // No row yet (e.g. before the migration ran): never lock anyone out.
  if (!sub) return { state: "active", locked: false, days_left: null, reason: "no_record", has_plan: false };
  if (sub.exempt) return { state: "exempt", locked: false, days_left: null, reason: "exempt", has_plan: false };

  const status = sub.status || "trialing";
  const hasPlan = Boolean(sub.stripe_subscription_id) && !["canceled", "incomplete"].includes(status);
  const trialEnd = ms(sub.trial_ends_at);
  const inAppTrial = trialEnd !== null && trialEnd > now;

  if (status === "active")
    return { state: "active", locked: false, days_left: null, reason: sub.cancel_at_period_end ? "canceling" : "paid", has_plan: true };

  if (status === "trialing" && hasPlan) {
    const end = trialEnd ?? now;
    return { state: "trial", locked: false, days_left: daysLeft(end, now), reason: "trial_with_card", has_plan: true };
  }

  if (status === "past_due") {
    const since = ms(sub.past_due_since) ?? now;
    const graceEnd = since + GRACE_DAYS * DAY;
    if (graceEnd > now)
      return { state: "grace", locked: false, days_left: daysLeft(graceEnd, now), reason: "payment_failed", has_plan: true };
    return { state: "locked", locked: true, days_left: 0, reason: "payment_failed", has_plan: true };
  }

  if (["unpaid", "paused"].includes(status))
    return { state: "locked", locked: true, days_left: 0, reason: "payment_failed", has_plan: true };

  // No working plan (never added a card, cancelled, or checkout never finished):
  // the free trial still counts until it runs out.
  if (inAppTrial)
    return { state: "trial", locked: false, days_left: daysLeft(trialEnd, now), reason: "trial_no_card", has_plan: false };
  return {
    state: "locked",
    locked: true,
    days_left: 0,
    reason: status === "canceled" && sub.stripe_subscription_id ? "canceled" : "trial_ended",
    has_plan: false,
  };
}

/** Trial end to pass to Stripe Checkout, or null to start billing now. Stripe needs it 48h+ ahead. */
export function checkoutTrialEnd(trialEndsAt, now = Date.now()) {
  const end = ms(trialEndsAt);
  if (end === null || end - now < 2 * DAY + 3600000) return null;
  return Math.floor(end / 1000);
}
