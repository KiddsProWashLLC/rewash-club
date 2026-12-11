// A company's extra service plans (the Plans screen) and how one turns into
// an agreement. Pure, so it can be tested with node --test.
//
// Agreements store services by CALENDAR quarter ({ "House wash": [1, 3] }),
// which is what the visit generator, the portal and the agreement page read.
// A plan describes its visits in its own order (visit 1, visit 2 …) and this
// file maps them onto calendar quarters for a given start date.

import { tierFor } from "../supabase/functions/_shared/sales-math.mjs";

export type PlanService = { name: string; visits: number[] };
export type ServicePlan = {
  id?: string;
  name: string;
  description?: string | null;
  visits_per_year: number;
  timing: "spread" | "seasons";
  seasons: number[];
  services: PlanService[];
  visit_names: string[];
  pricing: "flat" | "size";
  billing_frequency: "monthly" | "quarterly" | "annual";
  recurring_amount: number | string | null;
  setup_amount: number | string;
  size_tiers: { min: number; max: number | null; monthly: number | null }[];
  active: boolean;
  sort_order?: number;
};

export const SEASONS: Record<number, string> = {
  1: "Jan–Mar",
  2: "Apr–Jun",
  3: "Jul–Sep",
  4: "Oct–Dec",
};

/** Seasons a plan with N visits a year starts with: spread around the year. */
export function defaultSeasons(visits: number): number[] {
  return ({ 1: [2], 2: [2, 4], 3: [1, 2, 3], 4: [1, 2, 3, 4] } as Record<number, number[]>)[clampVisits(visits)];
}

export const clampVisits = (n: unknown) => Math.min(4, Math.max(1, Math.round(Number(n) || 1)));

export function blankPlan(): ServicePlan {
  return {
    name: "",
    description: "",
    visits_per_year: 2,
    timing: "spread",
    seasons: defaultSeasons(2),
    services: [{ name: "", visits: [] }],
    visit_names: [],
    pricing: "flat",
    billing_frequency: "monthly",
    recurring_amount: "",
    setup_amount: 0,
    size_tiers: [],
    active: true,
  };
}

/** Months between visits when they're spread evenly: 1 a year = 12, 2 = 6, 3 = 4, 4 = 3. */
export const spacingMonths = (visits: number) => 12 / clampVisits(visits);

const quarterOfMonth = (month0: number) => Math.floor((((month0 % 12) + 12) % 12) / 3) + 1;

/** Calendar quarter (1-4) of each visit, in the order the visits happen after the start date. */
export function visitQuarters(plan: Pick<ServicePlan, "visits_per_year" | "timing" | "seasons">, startsOn: string): number[] {
  const n = clampVisits(plan.visits_per_year);
  const startMonth = /^\d{4}-\d{2}/.test(startsOn || "") ? Number(startsOn.slice(5, 7)) - 1 : new Date().getMonth();
  if (plan.timing === "seasons") {
    const seasons = [...new Set((plan.seasons || []).map(Number))].filter((q) => q >= 1 && q <= 4).sort();
    const startQ = quarterOfMonth(startMonth);
    // The first visit is the first chosen season from the start date on.
    return [...seasons.filter((q) => q >= startQ), ...seasons.filter((q) => q < startQ)];
  }
  const gap = spacingMonths(n);
  return Array.from({ length: n }, (_, i) => quarterOfMonth(startMonth + i * gap));
}

/** Which visits (1..N) include a service. An empty list means every visit. */
export const serviceVisits = (service: PlanService, visits: number) =>
  service.visits?.length ? service.visits.filter((v) => v >= 1 && v <= visits) : Array.from({ length: visits }, (_, i) => i + 1);

/** The agreement's service_schedule for this plan and start date. */
export function planSchedule(plan: ServicePlan, startsOn: string): Record<string, unknown> {
  const quarters = visitQuarters(plan, startsOn);
  const n = quarters.length;
  const schedule: Record<string, unknown> = {};
  for (const service of plan.services || []) {
    const name = String(service.name || "").trim();
    if (!name) continue;
    const qs = serviceVisits(service, n).map((v) => quarters[v - 1]);
    schedule[name] = [...new Set([...((schedule[name] as number[]) || []), ...qs])].sort();
  }
  // Column names by calendar quarter; quarters without a visit stay blank.
  schedule._labels = [1, 2, 3, 4].map((q) => {
    const i = quarters.indexOf(q);
    return i < 0 ? "" : String(plan.visit_names?.[i] || "").trim() || `Visit ${i + 1}`;
  });
  return schedule;
}

/** The agreement price for a home, or null when the plan needs a quote for this size. */
export function planPrice(plan: ServicePlan, squareFeet?: number | string | null): number | null {
  if (plan.pricing === "size") {
    const tier = tierFor(squareFeet, plan.size_tiers);
    return tier?.monthly ?? null;
  }
  const amount = Number(plan.recurring_amount);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

/** What's wrong with a plan before it can be saved, or null. */
export function planProblem(plan: ServicePlan): string | null {
  if (!plan.name.trim()) return "Give the plan a name.";
  const n = clampVisits(plan.visits_per_year);
  if (plan.timing === "seasons" && new Set(plan.seasons).size !== n)
    return `Pick ${n} ${n === 1 ? "season" : "seasons"} for ${n} ${n === 1 ? "visit" : "visits"} a year.`;
  const services = plan.services.filter((s) => s.name.trim());
  if (!services.length) return "Add at least one service.";
  const covered = new Set(services.flatMap((s) => serviceVisits(s, n)));
  for (let v = 1; v <= n; v++) if (!covered.has(v)) return `Visit ${v} has no services. Check at least one service for it.`;
  if (plan.pricing === "flat") {
    const amount = Number(plan.recurring_amount);
    if (!Number.isFinite(amount) || amount <= 0) return "Enter the plan price.";
  } else if (!plan.size_tiers.some((t) => Number(t.monthly) > 0)) return "Enter a price for at least one home size.";
  if (!(Number(plan.setup_amount || 0) >= 0)) return "The setup charge can't be negative.";
  return null;
}

/** Row to save: cleaned up for the database. */
export function planRow(plan: ServicePlan, organizationId: string) {
  const n = clampVisits(plan.visits_per_year);
  return {
    organization_id: organizationId,
    name: plan.name.trim(),
    description: plan.description?.trim() || null,
    visits_per_year: n,
    timing: plan.timing,
    seasons: plan.timing === "seasons" ? [...new Set(plan.seasons)].sort() : [],
    services: plan.services
      .filter((s) => s.name.trim())
      .map((s) => ({ name: s.name.trim(), visits: s.visits.length >= n ? [] : [...s.visits].filter((v) => v <= n).sort() })),
    visit_names: plan.visit_names.slice(0, n).map((x) => String(x || "").trim()),
    pricing: plan.pricing,
    billing_frequency: plan.billing_frequency,
    recurring_amount: plan.pricing === "flat" ? Number(plan.recurring_amount) : null,
    setup_amount: Number(plan.setup_amount || 0),
    size_tiers: plan.pricing === "size" ? plan.size_tiers : [],
    active: plan.active,
    updated_at: new Date().toISOString(),
  };
}

/** "Twice a year · Apr–Jun and Oct–Dec" style summary. */
export function howOften(plan: Pick<ServicePlan, "visits_per_year" | "timing" | "seasons">): string {
  const n = clampVisits(plan.visits_per_year);
  const word = ({ 1: "Once a year", 2: "Twice a year", 3: "3 times a year", 4: "4 times a year" } as Record<number, string>)[n];
  if (plan.timing !== "seasons") return n === 1 ? word : `${word}, every ${spacingMonths(n)} months`;
  return `${word} · ${[...plan.seasons].sort().map((q) => SEASONS[q]).join(", ")}`;
}

/** Agreement columns that come from a plan. */
export function agreementFromPlan(plan: ServicePlan, startsOn: string) {
  return {
    service_plan_id: plan.id || null,
    visit_spacing_months: plan.timing === "spread" ? spacingMonths(plan.visits_per_year) : null,
    service_schedule: planSchedule(plan, startsOn),
    billing_frequency: plan.billing_frequency,
    setup_amount: Number(plan.setup_amount || 0),
  };
}
