// Pure helpers shared by the admin and member screens. Kept free of imports
// so they can be unit-tested with `node --test` directly.

type Row = Record<string, unknown>;

/** Split a list into chunks so `.in(...)` filters never exceed URL limits. */
export function chunk<T>(items: readonly T[], size = 100): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Agreement terms are stored as plain text with blank lines between clauses.
 * Older defaults were saved with a literal backslash-n ("\\n"), so treat that
 * the same as a real line break.
 */
export function termsParagraphs(terms: unknown): string[] {
  return String(terms ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\\n/g, "\n")
    .split(/\n\s*\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export type BillingSummary = {
  cadence: string;
  periodLabel: string;
  paymentsPerYear: number;
  recurring: number;
  setup: number;
  annual: number;
};

const CADENCE: Record<string, { label: string; period: string; perYear: number }> = {
  monthly: { label: "Monthly", period: "month", perYear: 12 },
  quarterly: { label: "Quarterly", period: "quarter", perYear: 4 },
  annual: { label: "Annual", period: "year", perYear: 1 },
};

/** What the customer actually pays, based on the agreement's own billing frequency. */
export function billingSummary(agreement: Row): BillingSummary {
  const key = String(agreement.billing_frequency || "monthly");
  const cadence = CADENCE[key] || CADENCE.monthly;
  const recurring = Number(agreement.recurring_amount || 0);
  const setup = Number(agreement.setup_amount || 0);
  const stored = agreement.annual_recurring_value;
  const annual =
    stored === "" || stored == null || Number.isNaN(Number(stored))
      ? recurring * cadence.perYear
      : Number(stored);
  return {
    cadence: cadence.label,
    periodLabel: cadence.period,
    paymentsPerYear: cadence.perYear,
    recurring,
    setup,
    annual,
  };
}

const ACTIVE_VISIT = ["in_progress", "on_the_way"];

/**
 * Choose the visit an admin photo upload belongs to: the visit being worked
 * now, else the most recently completed one, else the next scheduled one.
 */
export function pickPhotoVisit<T extends Row>(visits: readonly T[]): T | null {
  const live = visits.filter((v) => v.status !== "cancelled");
  const active = live.find((v) => ACTIVE_VISIT.includes(String(v.status)));
  if (active) return active;
  const time = (v: Row, key: string) => (v[key] ? new Date(String(v[key])).getTime() : 0);
  const completed = live
    .filter((v) => v.status === "completed")
    .sort((a, b) => time(b, "completed_at") - time(a, "completed_at") || time(b, "scheduled_start") - time(a, "scheduled_start"));
  if (completed.length) return completed[0];
  const upcoming = live
    .filter((v) => v.scheduled_start)
    .sort((a, b) => time(a, "scheduled_start") - time(b, "scheduled_start"));
  return upcoming[0] || live[0] || null;
}

/** Statuses where an agreement link can still be (re)sent to the customer. */
export const RESENDABLE_AGREEMENT = ["sent", "viewed"];

/** Visits whose title may follow the template; finished visits keep their history. */
export function templateMayRename(visit: Row): boolean {
  return !["completed", "cancelled"].includes(String(visit.status));
}

/**
 * A template change may only fill a visit's checklist when it is empty.
 * Existing checklists can hold priced add-ons, moved services or field
 * checkmarks, so they are never replaced.
 */
export function templateMayFillServices(visit: Row, serviceCount: number): boolean {
  return templateMayRename(visit) && !ACTIVE_VISIT.includes(String(visit.status)) && serviceCount === 0;
}
