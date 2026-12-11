// A company's extra service plans (the Plans screen) and how one turns into
// an agreement. Pure, so it can be tested with node --test.
//
// Agreements store services by CALENDAR quarter ({ "House wash": [1, 3] }),
// which is what the visit generator, the portal and the agreement page read.
// A plan describes its visits in its own order (visit 1, visit 2 …) and this
// file maps them onto calendar quarters for a given start date.

import { cleanTiers, tierFor, tierLabel } from "../supabase/functions/_shared/sales-math.mjs";
import { agreementPlanColumns, clampVisits, serviceVisits, spacingMonths, type PlanShape } from "../supabase/functions/_shared/plan-schedule.mjs";

export { clampVisits, planSchedule, planSnapshot, serviceVisits, spacingMonths, visitQuarters } from "../supabase/functions/_shared/plan-schedule.mjs";

/** price: the one-time price of one visit of the service (discount plans). */
export type PlanService = { name: string; visits: number[]; price?: number | string | null };
export type ServicePlan = {
  id?: string;
  name: string;
  description?: string | null;
  visits_per_year: number;
  timing: "spread" | "seasons";
  seasons: number[];
  services: PlanService[];
  visit_names: string[];
  /** flat / size: CARE-style (a set price; the first payment is months up front).
   *  discount: a percent off the one-time prices of the services. */
  pricing: "flat" | "size" | "discount";
  discount_percent?: number | string | null;
  /** Discount plans: what the customer pays for the first cleaning when they sign. Blank = the first visit at the plan discount. */
  first_charge?: number | string | null;
  billing_frequency: "monthly" | "quarterly" | "semiannual" | "annual";
  recurring_amount: number | string | null;
  setup_amount: number | string;
  /** Home sizes with a MONTHLY price each (like the main plan's size chart). */
  size_tiers: { min: number | string | null; max: number | string | null; monthly: number | string | null }[];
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

/** The agreement price for a home, or null when the plan needs a quote for this size. */
export function planPrice(plan: ServicePlan, squareFeet?: number | string | null): number | null {
  if (plan.pricing === "discount") return planCharges(plan, squareFeet).recurring;
  if (plan.pricing === "size") return planCharges(plan, squareFeet).recurring;
  const amount = Number(plan.recurring_amount);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

const PER_YEAR: Record<string, number> = { monthly: 12, quarterly: 4, semiannual: 2, annual: 1 };
const round2 = (n: number) => Math.round(n * 100) / 100;
const dollars = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export type PlanCharges = {
  /** Charged every billing period, starting the period after they sign. */
  recurring: number | null;
  /** Charged once when they sign (pays the first visit). */
  setup: number;
  /** CARE-style monthly: months of the price in the first payment. */
  prepayMonths: number;
  /** Discount plans: the services booked one time for a year, and the discount. */
  valueYear: number;
  discountPercent: number;
  perYear: number;
};

/**
 * What a customer on this plan pays.
 *  - CARE-style (flat / size): the first payment is the plan price for the
 *    company's months up front (monthly billing) or one billing period, and
 *    pays the first visit. Billing then starts the next period.
 *  - Discount: the year's one-time prices minus the discount, split into the
 *    billing periods. The first cleaning is charged on top when they sign,
 *    and billing starts the next period (Chase, Dec 2026).
 */
export function planCharges(plan: ServicePlan, squareFeet?: number | string | null, prepayMonths = 3): PlanCharges {
  const perYear = PER_YEAR[plan.billing_frequency] || 12;
  if (plan.pricing === "discount") {
    const n = clampVisits(plan.visits_per_year);
    const services = (plan.services || []).filter((x) => String(x.name || "").trim());
    const valueYear = services.reduce((sum, x) => sum + dollars(x.price) * serviceVisits(x, n).length, 0);
    const discountPercent = Math.min(90, Math.max(0, Number(plan.discount_percent) || 0));
    const off = 1 - discountPercent / 100;
    const firstVisit = services.filter((x) => serviceVisits(x, n).includes(1)).reduce((sum, x) => sum + dollars(x.price), 0) * off;
    const typed = plan.first_charge;
    const setup = typed !== null && typed !== undefined && typed !== "" ? dollars(typed) : round2(firstVisit);
    return { recurring: valueYear > 0 ? round2((valueYear * off) / perYear) : null, setup, prepayMonths: 0, valueYear, discountPercent, perYear };
  }
  // Size tiers are monthly prices; other billing charges that many months at a time.
  const monthly = plan.pricing === "size" ? (tierFor(squareFeet, plan.size_tiers)?.monthly ?? null) : null;
  const recurring = plan.pricing === "size" ? (monthly == null ? null : round2((monthly * 12) / perYear)) : dollars(plan.recurring_amount) || null;
  const months = plan.billing_frequency === "monthly" ? Math.max(0, Math.round(prepayMonths)) : 0;
  const setup = recurring == null ? 0 : round2(months ? recurring * months : recurring);
  return { recurring, setup, prepayMonths: months, valueYear: 0, discountPercent: 0, perYear };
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
  if (plan.pricing === "discount") {
    const missing = services.find((s) => !(Number(s.price) > 0));
    if (missing) return `Enter the one-time price for ${missing.name.trim()}.`;
    const d = Number(plan.discount_percent || 0);
    if (!(d >= 0 && d <= 90)) return "The plan discount must be between 0% and 90%.";
    if (plan.first_charge !== null && plan.first_charge !== undefined && plan.first_charge !== "" && !(Number(plan.first_charge) >= 0))
      return "The first charge can't be negative.";
  } else if (plan.pricing === "flat") {
    const amount = Number(plan.recurring_amount);
    if (!Number.isFinite(amount) || amount <= 0) return "Enter the plan price.";
  } else {
    const tiers = cleanTiers(plan.size_tiers);
    if (!tiers.some((t) => Number(t.monthly) > 0)) return "Enter a monthly price for at least one home size.";
    for (let i = 1; i < tiers.length; i++)
      if (tiers[i - 1].max === null || tiers[i].min <= (tiers[i - 1].max as number))
        return `The home sizes overlap: ${tierLabel(tiers[i - 1])} and ${tierLabel(tiers[i])}.`;
  }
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
      .map((s) => ({
        name: s.name.trim(),
        visits: s.visits.length >= n ? [] : [...s.visits].filter((v) => v <= n).sort(),
        ...(plan.pricing === "discount" ? { price: Number(s.price) || 0 } : {}),
      })),
    visit_names: plan.visit_names.slice(0, n).map((x) => String(x || "").trim()),
    pricing: plan.pricing,
    billing_frequency: plan.billing_frequency,
    recurring_amount: plan.pricing === "flat" ? Number(plan.recurring_amount) : null,
    // CARE-style plans take months up front instead of a setup fee.
    setup_amount: 0,
    discount_percent: plan.pricing === "discount" ? Number(plan.discount_percent) || 0 : 0,
    first_charge: plan.pricing === "discount" && plan.first_charge !== "" && plan.first_charge != null ? Number(plan.first_charge) : null,
    size_tiers: plan.pricing === "size" ? cleanTiers(plan.size_tiers).map((t) => ({ min: t.min, max: t.max, monthly: t.monthly })) : [],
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
export function agreementFromPlan(plan: ServicePlan, startsOn: string, squareFeet?: number | string | null, prepayMonths = 3) {
  return {
    ...agreementPlanColumns(plan as PlanShape, startsOn),
    billing_frequency: plan.billing_frequency,
    setup_amount: planCharges(plan, squareFeet, prepayMonths).setup,
  };
}
