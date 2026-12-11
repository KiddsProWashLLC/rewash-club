export type PlanShape = {
  id?: string | null;
  name?: string;
  visits_per_year: number;
  timing: "spread" | "seasons" | string;
  seasons: number[];
  services: { name: string; visits: number[] }[];
  visit_names: string[];
};
export function clampVisits(n: unknown): number;
export function spacingMonths(visits: number): number;
export function visitQuarters(plan: Pick<PlanShape, "visits_per_year" | "timing" | "seasons">, startsOn: string): number[];
export function serviceVisits(service: { visits: number[] }, visits: number): number[];
export function planSchedule(plan: Omit<PlanShape, "id" | "name">, startsOn: string): Record<string, unknown>;
export function agreementPlanColumns(plan: PlanShape, startsOn: string): { service_plan_id: string | null; visit_spacing_months: number | null; service_schedule: Record<string, unknown> };
export function planSnapshot(plan: PlanShape): Required<Omit<PlanShape, "id">> & { id: string | null };
