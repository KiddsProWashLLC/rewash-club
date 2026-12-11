// One-time work numbers for the home Dashboard and the CEO dashboard.
// Pure, so it can be tested with node --test. Dates are Eastern day keys
// ("2026-12-10"); month keys are "2026-12".

import { balanceCents, oneTimeTotals } from "../supabase/functions/_shared/sales-math.mjs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app
type Row = Record<string, any>;

const OPEN_JOB = ["unscheduled", "scheduled", "on_the_way", "in_progress"];

export function invoiceBalance(invoice: Row): number {
  if (["paid", "void", "draft"].includes(String(invoice.status))) return 0;
  return balanceCents(invoice) / 100;
}

export function oneTimeStats(
  { estimates = [], jobs = [], invoices = [] }: { estimates?: Row[]; jobs?: Row[]; invoices?: Row[] },
  todayKey: string,
  dayOf: (iso: string) => string,
) {
  const month = todayKey.slice(0, 7);
  const openEstimates = estimates.filter((e) => ["sent", "viewed"].includes(e.status));
  const openEstimateValue = openEstimates.reduce((sum, e) => sum + estimateValue(e), 0);
  const decided = estimates.filter((e) => ["approved", "declined"].includes(e.status));
  const approved = decided.filter((e) => e.status === "approved");
  const unpaid = invoices.filter((i) => invoiceBalance(i) > 0);
  const overdue = unpaid.filter((i) => i.due_date && String(i.due_date) < todayKey);
  const jobsDoneMonth = jobs.filter((j) => j.status === "completed" && j.completed_at && dayOf(j.completed_at).startsWith(month));
  // Money in this month for one-time work: invoices paid this month.
  const paidMonth = invoices.filter((i) => i.status === "paid" && i.paid_at && dayOf(i.paid_at).startsWith(month));
  const revenueMonth = paidMonth.reduce((sum, i) => sum + Number(i.amount_paid || i.total || 0), 0);
  const jobsToday = jobs.filter(
    (j) => j.scheduled_start && OPEN_JOB.includes(j.status) && j.status !== "unscheduled" && dayOf(j.scheduled_start) === todayKey,
  );
  const missedJobs = jobs.filter(
    (j) => j.scheduled_start && OPEN_JOB.includes(j.status) && j.status !== "unscheduled" && dayOf(j.scheduled_start) < todayKey,
  );
  const unscheduledJobs = jobs.filter((j) => j.status === "unscheduled");
  const toInvoice = jobs.filter(
    (j) => j.status === "completed" && !(j.invoices || []).some((i: Row) => i.status !== "void"),
  );
  const jobTotals = jobsDoneMonth.map((j) => Number(j.total || 0)).filter((n) => n > 0);
  return {
    openEstimates,
    openEstimateValue,
    closeRate: decided.length ? Math.round((approved.length / decided.length) * 100) : null,
    unpaid,
    unpaidTotal: unpaid.reduce((sum, i) => sum + invoiceBalance(i), 0),
    overdue,
    jobsToday,
    missedJobs,
    unscheduledJobs,
    toInvoice,
    jobsDoneMonth,
    revenueMonth,
    averageTicket: jobTotals.length ? jobTotals.reduce((a, b) => a + b, 0) / jobTotals.length : 0,
  };
}

/** What an estimate is worth: the chosen total once approved, else its cheapest one-time option. */
export function estimateValue(e: Row): number {
  if (e.status === "approved" && e.chosen_total != null) return Number(e.chosen_total);
  const totals = (Array.isArray(e.options) ? e.options : [])
    .filter((o: Row) => o.kind !== "plan")
    .map((o: Row) => oneTimeTotals(o, Number(e.tax_rate || 0)).total / 100);
  return totals.length ? Math.min(...totals) : 0;
}
