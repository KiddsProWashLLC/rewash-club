// When and how much a service plan charges. Pure functions with no imports so
// the edge functions (Deno), the web app (Vite) and `node --test` share them.

export const CADENCES = {
  monthly: { interval: "month", interval_count: 1, months: 1, label: "month" },
  quarterly: { interval: "month", interval_count: 3, months: 3, label: "quarter" },
  semiannual: { interval: "month", interval_count: 6, months: 6, label: "6 months" },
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
 *    start date when there is none.
 *  - A start date that is today or already past means the first recurring
 *    charge happens right away.
 *  - options.setupPaid: the company already took the first payment outside
 *    the app (cash, check). Nothing is charged for it, but the recurring start
 *    date stays exactly where it would have been: the first payment still
 *    covers the first period.
 */
export function billingPlan(agreement, today, options = {}) {
  const cadence = cadenceOf(agreement?.billing_frequency);
  const planSetupCents = toCents(agreement?.setup_amount);
  const setupPaid = Boolean(options?.setupPaid) && planSetupCents > 0;
  const setupCents = setupPaid ? 0 : planSetupCents;
  const recurringCents = toCents(agreement?.recurring_amount);
  const start = isDate(agreement?.starts_on) ? agreement.starts_on : today;
  let first = isDate(agreement?.billing_starts_on)
    ? agreement.billing_starts_on
    : planSetupCents > 0
      ? addMonths(start, cadence.months)
      : start;
  const startsNow = first <= today;
  if (startsNow) first = today;
  return {
    cadence,
    setupCents,
    planSetupCents,
    setupPaid,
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
