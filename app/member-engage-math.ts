import { companyTimeZone } from "./company-time.mjs";
// Pure helpers for the member portal's engagement cards (next visit
// countdown, plan value / savings, photo timeline). No imports, so they can
// be unit-tested with `node --test` directly.

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- rows straight from Supabase
type Row = Record<string, any>;

const DAY_MS = 86400000;

/** Calendar day (YYYY-MM-DD) in Eastern time. */
export function easternDay(value: string | number | Date): string {
  return new Date(value).toLocaleDateString("en-CA", { timeZone: companyTimeZone() });
}

/** Whole days between two Eastern calendar days (b - a). */
function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY_MS);
}

export type Countdown = { days: number; label: string; big: string; unit: string };

/**
 * "Today", "Tomorrow", "In 5 days", "In 3 weeks" for a scheduled start,
 * counted in Eastern calendar days. big/unit are for a large number tile
 * ("5" / "days").
 */
export function countdown(start: string | null | undefined, now: Date = new Date()): Countdown | null {
  if (!start) return null;
  const days = dayDiff(easternDay(now), easternDay(start));
  if (days < 0) return { days, label: days === -1 ? "Yesterday" : `${-days} days ago`, big: String(-days), unit: -days === 1 ? "day ago" : "days ago" };
  if (days === 0) return { days, label: "Today", big: "Today", unit: "" };
  if (days === 1) return { days, label: "Tomorrow", big: "1", unit: "day" };
  if (days < 14) return { days, label: `In ${days} days`, big: String(days), unit: "days" };
  if (days < 60) {
    const weeks = Math.round(days / 7);
    return { days, label: `In ${weeks} weeks`, big: String(days), unit: "days" };
  }
  const months = Math.round(days / 30);
  return { days, label: `In about ${months} months`, big: String(days), unit: "days" };
}

/** First name and last initial: "Jonathan R." */
export function shortName(name: string | null | undefined): string {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

export type PriceRow = { name: string; unit?: string | null; base_price_cents?: number | null; minimum_cents?: number | null };

const norm = (s: unknown) =>
  String(s || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * The one-time price (cents) of a plan service, matched to the company's
 * price book by name: an exact match first, then the longest price book name
 * found inside the service's name (or the other way round). Measured
 * services (per sq ft, per foot) count at their minimum, so the value shown
 * is never more than a member would really have paid. 0 when unknown.
 */
export function oneTimePriceCents(serviceName: string, prices: PriceRow[]): number {
  const name = norm(serviceName);
  if (!name) return 0;
  const priceOf = (p: PriceRow) => {
    const unit = String(p.unit || "flat");
    const base = Number(p.base_price_cents || 0);
    const min = Number(p.minimum_cents || 0);
    return unit === "flat" || unit === "each" ? Math.max(base, min) : min;
  };
  const exact = prices.find((p) => norm(p.name) === name);
  if (exact) return priceOf(exact);
  let best: PriceRow | null = null;
  for (const p of prices) {
    const pn = norm(p.name);
    if (pn.length < 4) continue;
    const hit = ` ${name} `.includes(` ${pn} `) || ` ${pn} `.includes(` ${name} `);
    if (hit && (!best || pn.length > norm(best.name).length)) best = p;
  }
  return best ? priceOf(best) : 0;
}

const PER_YEAR: Record<string, number> = { monthly: 12, quarterly: 4, semiannual: 2, annual: 1 };

/** Charges made between from and to for a plan billed from start (inclusive of a charge on start). */
function chargesBetween(start: Date, from: Date, to: Date, perYear: number): number {
  const step = 12 / perYear;
  let count = 0;
  for (let i = 0; i < 400; i++) {
    const d = new Date(start);
    d.setMonth(d.getMonth() + i * step);
    if (d > to) break;
    if (d >= from) count++;
  }
  return count;
}

export type PlanValue = {
  /** One-time price of the work done in the last 12 months (cents). */
  valueCents: number;
  servicesDone: number;
  visitsDone: number;
  touchupsDone: number;
  /** About what the member paid in that time (cents), or null when unknown. */
  paidCents: number | null;
  /** valueCents - paidCents when positive, else 0. */
  savingsCents: number;
  /** Price of the plan per period, for "Your plan: $200/month". */
  recurring: number;
  periodLabel: string;
};

/**
 * What a member's completed work this past year would have cost as one-time
 * jobs, against about what they paid for the plan in the same time.
 */
export function planValue({
  visits,
  touchups = [],
  prices,
  agreement,
  now = new Date(),
}: {
  visits: Row[];
  touchups?: Row[];
  prices: PriceRow[];
  agreement?: Row | null;
  now?: Date;
}): PlanValue {
  const from = new Date(now.getTime() - 365 * DAY_MS);
  const recent = (v: Row) => {
    const when = v.completed_at || v.scheduled_start || v.updated_at;
    return when && new Date(when) >= from && new Date(when) <= now;
  };
  const done = visits.filter((v) => v.status === "completed" && recent(v));
  let valueCents = 0,
    servicesDone = 0;
  for (const v of done)
    for (const s of v.visit_services || []) {
      if (!s.completed) continue;
      servicesDone++;
      valueCents += oneTimePriceCents(s.service_name, prices);
    }
  const touchupsDone = touchups.filter((t) => t.status === "completed" && recent(t)).length;

  let paidCents: number | null = null,
    recurring = 0,
    periodLabel = "month";
  if (agreement) {
    const key = String(agreement.billing_frequency || "monthly");
    const perYear = PER_YEAR[key] || 12;
    periodLabel = { 12: "month", 4: "quarter", 2: "6 months", 1: "year" }[perYear] || "month";
    recurring = Number(agreement.recurring_amount || 0);
    const startText = agreement.starts_on || String(agreement.accepted_at || "").slice(0, 10);
    const start = startText ? new Date(`${String(startText).slice(0, 10)}T12:00:00Z`) : null;
    if (start && !Number.isNaN(start.getTime()) && recurring > 0) {
      const charges = chargesBetween(start, from, now, perYear);
      const setup = start >= from ? Number(agreement.setup_amount || 0) : 0;
      paidCents = Math.round((charges * recurring + setup) * 100);
    }
  }
  return {
    valueCents,
    servicesDone,
    visitsDone: done.length,
    touchupsDone,
    paidCents,
    savingsCents: paidCents == null ? 0 : Math.max(0, valueCents - paidCents),
    recurring,
    periodLabel,
  };
}

export type PhotoGroup = {
  key: string;
  title: string;
  subtitle: string;
  date: string;
  before: Row[];
  after: Row[];
  other: Row[];
};

/**
 * Photos grouped by the visit or touch-up they came from, newest first, each
 * split into before / after / other so the portal can show a side-by-side.
 */
export function photoTimeline(photos: Row[], visits: Row[], touchups: Row[]): PhotoGroup[] {
  const groups = new Map<string, PhotoGroup>();
  const fmtDay = (d: string) =>
    new Date(d).toLocaleDateString("en-US", { timeZone: companyTimeZone(), month: "short", day: "numeric", year: "numeric" });
  for (const p of photos) {
    let key: string, title: string, subtitle: string, date: string;
    if (p.visit_id) {
      const v = visits.find((x) => x.id === p.visit_id);
      key = `v:${p.visit_id}`;
      title = v?.title || "Visit";
      date = v?.scheduled_start || p.created_at;
      subtitle = `${v ? `Year ${v.service_year || 1} · Visit ${v.quarter}` : "Visit"} · ${fmtDay(date)}`;
    } else if (p.touchup_id) {
      const t = touchups.find((x) => x.id === p.touchup_id);
      key = `t:${p.touchup_id}`;
      title = t?.issue_type ? `Touch-up: ${t.issue_type}` : "Touch-up";
      date = t?.scheduled_start || t?.created_at || p.created_at;
      subtitle = `Touch-up · ${fmtDay(date)}`;
    } else {
      key = "other";
      title = "Other photos";
      date = p.created_at;
      subtitle = "";
    }
    if (!groups.has(key)) groups.set(key, { key, title, subtitle, date, before: [], after: [], other: [] });
    const g = groups.get(key)!;
    const stage = String(p.stage || "").toLowerCase();
    (stage === "before" ? g.before : stage === "after" ? g.after : g.other).push(p);
  }
  return [...groups.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

/** The newest group that has both a before and an after photo. */
export function latestPair(groups: PhotoGroup[]): PhotoGroup | null {
  return groups.find((g) => g.before.length && g.after.length) || null;
}
