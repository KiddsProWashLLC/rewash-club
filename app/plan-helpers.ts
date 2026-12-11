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
  semiannual: { label: "Twice a year", period: "6 months", perYear: 2 },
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

/** Agreements an admin can still change. Signed or declined agreements are a record. */
export const EDITABLE_AGREEMENT = ["draft", "sent", "viewed"];

export type TimelineEntry = { at: string; label: string; detail?: string; tone: "ok" | "bad" | "info" | "idle" };

const EVENT_LABELS: Record<string, [string, TimelineEntry["tone"]]> = {
  created: ["Draft created", "idle"],
  edited: ["Agreement edited", "idle"],
  sent: ["Sent to customer", "info"],
  link_created: ["Secure link copied", "info"],
  email_failed: ["Email failed", "bad"],
  viewed: ["Customer opened it", "info"],
  accepted: ["Signed", "ok"],
  declined: ["Declined", "bad"],
  admin_notified: ["Your team was emailed", "idle"],
  payment_link: ["Card link created", "info"],
  payment_recorded: ["First payment marked paid", "ok"],
  payment_removed: ["First payment record removed", "idle"],
  billing_canceled: ["Billing stopped", "bad"],
};

/**
 * One newest-first history for an agreement. Uses the event log when it is
 * readable and fills in from the agreement's own timestamps, so the history
 * still shows sent, viewed and signed when no event row exists for them.
 */
export function agreementTimeline(agreement: Row, events: readonly Row[] = []): TimelineEntry[] {
  const entries: TimelineEntry[] = events
    .filter((e) => e.created_at)
    .map((e) => {
      const type = String(e.event_type || "");
      const [label, tone] = EVENT_LABELS[type] || [type.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()), "idle" as const];
      return { at: String(e.created_at), label, detail: e.note ? String(e.note) : undefined, tone };
    });
  const has = (label: string) => entries.some((e) => e.label === label);
  const stamp = (key: string, type: string, detail?: string) => {
    const at = agreement[key];
    const [label, tone] = EVENT_LABELS[type];
    if (at && !has(label)) entries.push({ at: String(at), label, detail, tone });
  };
  stamp("created_at", "created");
  stamp("sent_at", "sent");
  stamp("viewed_at", "viewed");
  stamp("accepted_at", "accepted", agreement.accepted_by_name ? `Signed by ${agreement.accepted_by_name}` : undefined);
  stamp("declined_at", "declined");
  return entries.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}

export type NewPlanInput = {
  mode: "new" | "existing";
  member_id?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  title?: string;
  recurring_amount?: string | number;
  setup_amount?: string | number;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The first problem with a New plan form, or null when it can be saved. */
export function newPlanProblem(input: NewPlanInput): string | null {
  if (input.mode === "existing") {
    if (!input.member_id) return "Choose the customer.";
  } else {
    if (!input.first_name?.trim() || !input.last_name?.trim()) return "Enter the customer's first and last name.";
    if (!EMAIL.test(String(input.email || "").trim())) return "Enter a valid email address.";
    if (input.phone && String(input.phone).replace(/\D/g, "").length < 10) return "Enter a 10-digit phone number, or leave it blank.";
    if (!input.address?.trim() || !input.city?.trim() || !input.state?.trim() || !input.zip?.trim())
      return "Enter the full property address.";
  }
  if (!String(input.title || "").trim()) return "Give the plan a name.";
  const recurring = Number(input.recurring_amount);
  if (!Number.isFinite(recurring) || recurring <= 0) return "Enter the recurring price.";
  const setup = Number(input.setup_amount || 0);
  if (!Number.isFinite(setup) || setup < 0) return "The setup charge can't be negative.";
  return null;
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Calendar quarter (1-4) of a YYYY-MM-DD date: Jan-Mar 1, Apr-Jun 2, Jul-Sep 3, Oct-Dec 4. */
export function startQuarter(start: string): number {
  const month = /^\d{4}-\d{2}/.test(start || "") ? Number(start.slice(5, 7)) : 1;
  return Math.floor((month - 1) / 3) + 1;
}

/**
 * Plans follow the calendar. The template's columns are the calendar quarters
 * Q1-Q4, and the start month picks the first one: an April start does Q2 on
 * visit 1, then Q3, Q4 and Q1. The same rule lives in the database function
 * care_plan_quarter, which creates the visits.
 */
export function planQuarter(start: string, visitNumber: number): number {
  return ((startQuarter(start) - 1 + visitNumber - 1) % 4) + 1;
}

/** Which visit (1-4) of the plan year does a quarter column's services. */
export function visitForQuarter(start: string, quarter: number): number {
  return ((quarter - startQuarter(start) + 4) % 4) + 1;
}

const QUARTER_SPANS: Record<string, string> = { "1": "Jan–Mar", "2": "Apr–Jun", "3": "Jul–Sep", "4": "Oct–Dec" };

/** Month of the visit for each quarter column (Q1-Q4), from the start date (YYYY-MM-DD). */
export function cycleMonths(start: string): Record<string, string> {
  if (!/^\d{4}-\d{2}/.test(start || "")) return { ...QUARTER_SPANS };
  const month = Number(start.slice(5, 7)) - 1;
  return Object.fromEntries(
    [1, 2, 3, 4].map((quarter) => [String(quarter), MONTH_NAMES[(month + (visitForQuarter(start, quarter) - 1) * 3) % 12]]),
  );
}

/** "Visit 1 · April" for a quarter column, or the quarter's months when there is no start date. */
export function quarterCaption(start: string, quarter: number): string {
  if (!/^\d{4}-\d{2}/.test(start || "")) return QUARTER_SPANS[String(quarter)];
  return `Visit ${visitForQuarter(start, quarter)} · ${cycleMonths(start)[String(quarter)]}`;
}

/**
 * Quarter columns an agreement uses. Plans from the Plans screen can have 1-3
 * visits a year, so only quarters with services count. A schedule with no
 * services at all shows all four, as before.
 */
export function usedQuarters(schedule: unknown): number[] {
  const used = new Set<number>();
  if (schedule && typeof schedule === "object")
    for (const [service, visits] of Object.entries(schedule as Record<string, unknown>))
      if (service !== "_labels" && Array.isArray(visits)) for (const q of visits) if (Number(q) >= 1 && Number(q) <= 4) used.add(Number(q));
  return used.size ? [...used].sort() : [1, 2, 3, 4];
}

/** "Visit 2 · August" for a quarter column of a plan that uses only some quarters. */
export function usedQuarterCaption(start: string, quarter: number, used: number[]): string {
  if (used.length === 4) return quarterCaption(start, quarter);
  if (!/^\d{4}-\d{2}/.test(start || "")) return QUARTER_SPANS[String(quarter)];
  const order = [...used].sort((a, b) => visitForQuarter(start, a) - visitForQuarter(start, b));
  return `Visit ${order.indexOf(quarter) + 1} · ${cycleMonths(start)[String(quarter)]}`;
}

/** Services in each visit (1-4), from an agreement's service schedule. */
export function servicesByVisit(schedule: unknown): Record<number, string[]> {
  const out: Record<number, string[]> = { 1: [], 2: [], 3: [], 4: [] };
  if (!schedule || typeof schedule !== "object") return out;
  for (const [service, visits] of Object.entries(schedule as Record<string, unknown>)) {
    if (service === "_labels" || !Array.isArray(visits)) continue;
    for (const visit of visits) if (out[Number(visit)]) out[Number(visit)].push(service);
  }
  return out;
}

// Membership rows carry many other columns the portal reads (plan_name, free_months_earned...).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MembershipLike = { status?: string | null; started_on?: string | null; created_at?: string | null; [column: string]: any };
const CLOSED_MEMBERSHIP = ["paused", "cancelled", "canceled", "ended", "expired", "inactive"];

/** The membership the portal should show: an active one first, then the newest. */
export function currentMembership<T extends MembershipLike>(memberships: T[] | null | undefined): T | undefined {
  const list = [...(memberships || [])];
  list.sort((a, b) => String(b.started_on || b.created_at || "").localeCompare(String(a.started_on || a.created_at || "")));
  return list.find((m) => m.status === "active") || list[0];
}

/**
 * Whether a signed-in member gets the portal. Invited and active members do,
 * unless every membership they have is paused, cancelled or ended.
 * A missing membership row no longer locks an active member out.
 */
export function portalOpen(member: { status?: string | null; memberships?: MembershipLike[] | null }): boolean {
  if (member.status === "invited") return true;
  if (member.status !== "active") return false;
  const list = member.memberships || [];
  return !list.length || !list.every((m) => CLOSED_MEMBERSHIP.includes(String(m.status || "")));
}

/** Status words for the closed-portal screen. */
export function closedReason(member: { status?: string | null; memberships?: MembershipLike[] | null }): string {
  const status = member.status === "active" ? currentMembership(member.memberships || [])?.status : member.status;
  return String(status || "inactive").replaceAll("_", " ");
}

/** An ilike pattern that matches this exact text, ignoring case (escapes % _ and \). */
export function likeExact(text: string): string {
  return text.trim().replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Calendar quarter of each visit of a plan year, in visit order, for a plan
 * that may skip quarters (a twice-a-year plan has 2). Visit n is list[n-1].
 */
export function visitOrderQuarters(schedule: unknown, start: string): number[] {
  const used = usedQuarters(schedule);
  return [...used].sort((a, b) => visitForQuarter(start, a) - visitForQuarter(start, b));
}
