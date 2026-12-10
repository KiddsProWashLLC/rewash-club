// When and how much a service plan charges. Pure functions with no imports so
// the edge functions (Deno), the web app (Vite) and `node --test` share them.

export const CADENCES = {
  monthly: { interval: "month", interval_count: 1, months: 1, label: "month" },
  quarterly: { interval: "month", interval_count: 3, months: 3, label: "quarter" },
  annual: { interval: "year", interval_count: 1, months: 12, label: "year" },
};

export const cadenceOf = (frequency) =>
  CADENCES[String(frequency || "monthly")] || CADENCES.monthly;

export const toCents = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
};

const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));

/** Add whole months to a YYYY-MM-DD date, keeping the day where the month allows. */
export function addMonths(isoDate, months) {
  const [y, m, d] = String(isoDate).split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, lastDay));
  return first.toISOString().slice(0, 10);
}

/**
 * The charges for one agreement.
 *  - The setup amount (first payment) is charged when the customer adds a card.
 *  - The recurring amount starts on billing_starts_on when the company set one.
 *    Otherwise it starts one billing period after the plan start date when there
 *    is a first payment (that payment covers the first period), or on the plan
 *    start date when there is none. prepaid_months, when set, is how many months
 *    the first payment covers instead of one billing period.
 *  - A start date that is today or already past means the first recurring
 *    charge happens right away.
 */
export function billingPlan(agreement, today) {
  const cadence = cadenceOf(agreement?.billing_frequency);
  const setupCents = toCents(agreement?.setup_amount);
  const recurringCents = toCents(agreement?.recurring_amount);
  const start = isDate(agreement?.starts_on) ? agreement.starts_on : today;
  // prepaid_months: the first payment covers that many months (for example
  // 3 months paid up front), so recurring billing starts after them.
  const prepaid = Math.min(12, Math.max(0, Math.round(Number(agreement?.prepaid_months) || 0)));
  let first = isDate(agreement?.billing_starts_on)
    ? agreement.billing_starts_on
    : setupCents > 0
      ? addMonths(start, prepaid || cadence.months)
      : start;
  const startsNow = first <= today;
  if (startsNow) first = today;
  return {
    cadence,
    setupCents,
    recurringCents,
    firstRecurringOn: recurringCents > 0 ? first : null,
    recurringStartsNow: recurringCents > 0 && startsNow,
    dueNowCents: setupCents + (recurringCents > 0 && startsNow ? recurringCents : 0),
    chargesAnything: setupCents > 0 || recurringCents > 0,
  };
}

/** Stripe subscription status -> the status ReWash shows. */
export function billingStatusFromStripe(status) {
  switch (String(status || "")) {
    case "active":
    case "trialing":
      return "active";
    case "past_due":
    case "unpaid":
    case "incomplete":
      return "past_due";
    case "canceled":
    case "incomplete_expired":
      return "canceled";
    case "paused":
      return "paused";
    default:
      return "active";
  }
}
