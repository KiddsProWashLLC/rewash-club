export type Unit = "flat" | "each" | "sqft" | "linear_ft" | "hour";
export type Frequency = "monthly" | "quarterly" | "semiannual" | "annual";
export type EstimateItem = {
  id: string;
  catalog_id?: string | null;
  name: string;
  description?: string | null;
  unit?: Unit;
  quantity?: number | string;
  unit_price?: number | string;
  minimum?: number | string;
  taxable?: boolean;
  optional?: boolean;
  times_per_year?: number | string;
};
export type EstimateOption = {
  id: string;
  kind: "one_time" | "plan";
  name: string;
  description?: string | null;
  recommended?: boolean;
  items: EstimateItem[];
  discount?: number | string;
  billing_frequency?: Frequency;
  plan_discount_percent?: number | string | null;
  price_override?: number | string | null;
  setup_amount?: number | string | null;
  /** Months the first payment covers (monthly plans). */
  prepay_months?: number | string | null;
  /** A saved plan (Plans screen) this option came from: its visits and timing. */
  service_plan?: { id: string | null; name: string; visits_per_year: number; timing: string; seasons: number[]; services: { name: string; visits: number[] }[]; visit_names: string[] } | null;
  /** Home size the plan price came from. */
  square_feet?: number | string | null;
  /** What a home this size typically pays a year for all of it one time (dollars). */
  value_year?: number | string | null;
};
export type SizeTier = { min: number; max: number | null; monthly: number | null; value?: number | null };
export type Line = EstimateItem & { cents: number };
export const UNITS: Record<Unit, { label: string; short: string }>;
export const FREQUENCIES: Record<Frequency, { label: string; perYear: number }>;
export const MAX_TIMES_PER_YEAR: number;
export function toCents(dollars: unknown): number;
export function fromCents(cents: unknown): number;
export function lineCents(item: Partial<EstimateItem>): number;
export function timesPerYear(item: Partial<EstimateItem>): number;
export function quartersFor(times: number): number[];
export function oneTimeTotals(
  option: Partial<EstimateOption>,
  taxRatePercent?: number,
  chosenOptional?: string[] | null,
): { lines: Line[]; subtotal: number; discount: number; tax: number; total: number };
export function planTotals(
  option: Partial<EstimateOption>,
  defaults?: { plan_discount_percent?: number },
): {
  lines: (Line & { times: number; yearCents: number; quarters: number[] })[];
  frequency: Frequency;
  perYear: number;
  discountPercent: number;
  oneTimeYear: number;
  pricedYear: number;
  valueFromSize: boolean;
  periodCents: number;
  planYear: number;
  setup: number;
  prepayMonths: number;
  firstPaymentCents: number;
  savingsYear: number;
  monthlyCents: number;
  visitsPerYear: number;
};
export const DEFAULT_SIZE_TIERS: SizeTier[];
export const DEFAULT_PLAN_SERVICES: { name: string; times_per_year: number }[];
export function cleanTiers(tiers: unknown): SizeTier[];
export function withDefaultValues<T>(tiers: T): T;
export function tierFor(squareFeet: unknown, tiers: unknown): SizeTier | null;
export function tierLabel(tier: SizeTier | null): string;
export function planSchedule(option: Partial<EstimateOption>): Record<string, number[]>;
export function invoiceTotals(
  items?: Partial<EstimateItem>[],
  taxRatePercent?: number,
  discount?: number,
): { lines: Line[]; subtotal: number; discount: number; tax: number; total: number };
export function estimateProblem(estimate: any): string;
export function estimateShownStatus(estimate: any, today?: string): string;
export function invoiceShownStatus(invoice: any, today?: string): string;
export function balanceCents(invoice: any): number;
export function formatMoney(cents: number): string;
export type ServicePricing = {
  flatCents: number;
  flatUnit: Unit;
  rateCents: number;
  rateUnit: "sqft" | "linear_ft" | null;
  minimumCents: number;
};
export function servicePricing(service: any): ServicePricing;
export function servicePriceText(service: any, money?: (cents: number) => string): string;
export declare const MAX_CARD_FEE_PERCENT: number;
export declare function cardFeePercent(settings: any): number;
export declare function isOneTimeCustomer(member: any): boolean;
export declare function invoiceCardFeePercent(settings: any, invoice: any, member: any): number;
export declare function cardFeeCents(owedCents: number, percent: number): number;
export type DepositType = "none" | "percent" | "fixed";
export type DepositSettings = { deposit_type: DepositType; deposit_value: number };
export declare const DEPOSIT_TYPES: DepositType[];
export declare function cleanDeposit(source: any): DepositSettings;
export declare function depositCents(source: any, totalCents: number): number;
export declare function depositLabel(source: any): string;
export declare function defaultDeposit(settings: any): DepositSettings;
export declare function depositOwedCents(job: any): number;
