// When money is coming in: plan card charges Stripe will take, failed
// payments, cards about to expire, plans with no card, and open invoices.
// Pure, so it can be tested with node --test. Dates are day keys ("2026-12-11").

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app
type Row = Record<string, any>;

const MONTHS: Record<string, number> = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };
export const monthsPerCharge = (frequency?: string | null) => MONTHS[String(frequency || "monthly")] || 1;

/** Add whole months to a YYYY-MM-DD date, keeping the day where the month allows. */
export function addMonthsKey(isoDate: string, months: number) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, lastDay));
  return first.toISOString().slice(0, 10);
}

export const addDaysKey = (isoDate: string, days: number) => {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Whole days from today to a day key (negative = in the past). */
export const daysBetween = (fromKey: string, toKey: string) =>
  Math.round((Date.parse(`${toKey}T12:00:00Z`) - Date.parse(`${fromKey}T12:00:00Z`)) / 86400000);

/** "today", "tomorrow", "in 3 days", "2 days ago". */
export function whenLabel(todayKey: string, dateKey: string) {
  const n = daysBetween(todayKey, dateKey);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}

/** Last day a card works, from Stripe's "MM/YY". */
export function cardExpiresOn(cardExp?: string | null): string | null {
  const match = /^(\d{1,2})\/(\d{2,4})$/.exec(String(cardExp || "").trim());
  if (!match) return null;
  const month = Number(match[1]);
  const year = match[2].length === 2 ? 2000 + Number(match[2]) : Number(match[2]);
  if (month < 1 || month > 12) return null;
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

export type Charge = {
  key: string;
  date: string;
  amount: number;
  agreementId: string;
  memberId: string;
  /** false for the date Stripe has on file; true for later repeats we worked out. */
  projected: boolean;
  /** The card expires before this charge. */
  cardExpired: boolean;
  row: Row;
};

/** Plans Stripe is billing: active, or past due (Stripe is still retrying). */
const BILLING = new Set(["active", "past_due"]);

/**
 * Every automatic plan charge from today through `days` from now.
 * Uses the next charge date Stripe reported; if that date is stale (a missed
 * webhook) it rolls forward by the plan's billing period, never backward.
 */
export function upcomingCharges(billing: Row[], todayKey: string, days = 60): Charge[] {
  const end = addDaysKey(todayKey, days);
  const out: Charge[] = [];
  for (const row of billing) {
    if (!BILLING.has(String(row.status))) continue;
    const amount = Number(row.recurring_amount || 0);
    if (!(amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(String(row.next_payment_on || ""))) continue;
    const step = monthsPerCharge(row.billing_frequency);
    let date = String(row.next_payment_on);
    let projected = false;
    for (let guard = 0; date < todayKey && guard < 600; guard++) {
      date = addMonthsKey(String(row.next_payment_on), step * (guard + 1));
      projected = true;
    }
    const expires = cardExpiresOn(row.card_exp);
    for (let i = 0; date <= end && i < 400; i++) {
      out.push({
        key: `${row.agreement_id}:${date}`,
        date,
        amount,
        agreementId: row.agreement_id,
        memberId: row.member_id,
        projected,
        cardExpired: Boolean(expires && expires < date),
        row,
      });
      date = addMonthsKey(date, step);
      projected = true;
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
}

export const sumAmount = (rows: { amount: number }[]) =>
  Math.round(rows.reduce((sum, r) => sum + Number(r.amount || 0), 0) * 100) / 100;

/** Charges due on or before `days` from today. */
export const within = (charges: Charge[], todayKey: string, days: number) => {
  const end = addDaysKey(todayKey, days);
  return charges.filter((c) => c.date <= end);
};

/** Cards that expire within `days` (or already have) on plans still billing. */
export function expiringCards(billing: Row[], todayKey: string, days = 60) {
  const end = addDaysKey(todayKey, days);
  return billing
    .filter((row) => BILLING.has(String(row.status)))
    .map((row) => ({ row, expiresOn: cardExpiresOn(row.card_exp) }))
    .filter((x): x is { row: Row; expiresOn: string } => Boolean(x.expiresOn && x.expiresOn <= end))
    .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
}

/** Plans whose last charge failed. */
export const pastDue = (billing: Row[]) => billing.filter((row) => row.status === "past_due");

/**
 * Signed plans that charge something but have no card billing them: no
 * billing row yet, or still waiting on the customer to add a card.
 */
export function plansWithoutCard(agreements: Row[], billing: Row[]) {
  const byAgreement = new Map(billing.map((b) => [b.agreement_id, b]));
  return agreements.filter((a) => {
    if (a.status !== "accepted" || !(Number(a.recurring_amount || 0) > 0)) return false;
    if (a.members?.status && ["cancelled", "canceled", "inactive"].includes(String(a.members.status))) return false;
    const b = byAgreement.get(a.id);
    return !b || b.status === "card_needed";
  });
}

/** One-time invoices still owed, soonest due first (no due date last). */
export function openInvoices(invoices: Row[], todayKey: string) {
  return invoices
    .filter((i) => ["sent", "viewed", "overdue", "partial"].includes(String(i.status)))
    .map((i) => ({
      row: i,
      owed: Math.max(0, Math.round((Number(i.total || 0) - Number(i.amount_paid || 0)) * 100) / 100),
      dueOn: i.due_date ? String(i.due_date).slice(0, 10) : null,
    }))
    .filter((i) => i.owed > 0)
    .map((i) => ({ ...i, overdue: Boolean(i.dueOn && i.dueOn < todayKey) }))
    .sort((a, b) => (a.dueOn || "9999").localeCompare(b.dueOn || "9999"));
}
