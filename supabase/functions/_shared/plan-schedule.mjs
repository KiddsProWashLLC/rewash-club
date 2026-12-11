// How a saved service plan (Plans screen) maps onto calendar quarters.
// Shared by the app and the edge functions (estimate approval), so both
// build the same agreement schedule.
//
// Agreements store services by CALENDAR quarter ({ "House wash": [1, 3] }).
// A plan lists its visits in its own order (visit 1, visit 2 …).

export const clampVisits = (n) => Math.min(4, Math.max(1, Math.round(Number(n) || 1)));

/** Months between visits when they're spread evenly: 1 a year = 12, 2 = 6, 3 = 4, 4 = 3. */
export const spacingMonths = (visits) => 12 / clampVisits(visits);

const quarterOfMonth = (month0) => Math.floor((((month0 % 12) + 12) % 12) / 3) + 1;

/** Calendar quarter (1-4) of each visit, in the order the visits happen after the start date. */
export function visitQuarters(plan, startsOn) {
  const n = clampVisits(plan?.visits_per_year);
  const startMonth = /^\d{4}-\d{2}/.test(startsOn || "") ? Number(startsOn.slice(5, 7)) - 1 : new Date().getMonth();
  if (plan?.timing === "seasons") {
    const seasons = [...new Set((plan.seasons || []).map(Number))].filter((q) => q >= 1 && q <= 4).sort();
    const startQ = quarterOfMonth(startMonth);
    // The first visit is the first chosen season from the start date on.
    return [...seasons.filter((q) => q >= startQ), ...seasons.filter((q) => q < startQ)];
  }
  const gap = spacingMonths(n);
  return Array.from({ length: n }, (_, i) => quarterOfMonth(startMonth + i * gap));
}

/** Which visits (1..N) include a service. An empty list means every visit. */
export const serviceVisits = (service, visits) =>
  service?.visits?.length ? service.visits.filter((v) => v >= 1 && v <= visits) : Array.from({ length: visits }, (_, i) => i + 1);

/** The agreement's service_schedule for this plan and start date. */
export function planSchedule(plan, startsOn) {
  const quarters = visitQuarters(plan, startsOn);
  const n = quarters.length;
  const schedule = {};
  for (const service of plan?.services || []) {
    const name = String(service?.name || "").trim();
    if (!name) continue;
    const qs = serviceVisits(service, n).map((v) => quarters[v - 1]);
    schedule[name] = [...new Set([...(schedule[name] || []), ...qs])].sort();
  }
  // Column names by calendar quarter; quarters without a visit stay blank.
  schedule._labels = [1, 2, 3, 4].map((q) => {
    const i = quarters.indexOf(q);
    return i < 0 ? "" : String(plan?.visit_names?.[i] || "").trim() || `Visit ${i + 1}`;
  });
  return schedule;
}

/** Agreement columns that come from a plan. */
export function agreementPlanColumns(plan, startsOn) {
  return {
    service_plan_id: plan?.id || null,
    visit_spacing_months: plan?.timing === "spread" ? spacingMonths(plan.visits_per_year) : null,
    service_schedule: planSchedule(plan, startsOn),
  };
}

/** The part of a saved plan an estimate option keeps, so later edits to the plan don't change a sent estimate. */
export function planSnapshot(plan) {
  return {
    id: plan.id || null,
    name: plan.name,
    visits_per_year: clampVisits(plan.visits_per_year),
    timing: plan.timing === "seasons" ? "seasons" : "spread",
    seasons: plan.seasons || [],
    services: (plan.services || []).map((s) => ({ name: s.name, visits: s.visits || [] })),
    visit_names: plan.visit_names || [],
  };
}
