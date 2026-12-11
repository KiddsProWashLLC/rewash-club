// Estimate and invoice math, shared by the admin screens, the public
// estimate/invoice pages and the edge functions (so the price a customer
// approves is the price the server charges). Pure: no imports, no I/O.
//
// Money is handled in whole cents internally. Item prices are stored in
// dollars (numbers) on the estimate's options JSON.

export const UNITS = {
  flat: { label: "Flat price", short: "" },
  each: { label: "Per item", short: "each" },
  sqft: { label: "Per sq ft", short: "sq ft" },
  linear_ft: { label: "Per linear ft", short: "linear ft" },
  hour: { label: "Per hour", short: "hour" },
};

export const FREQUENCIES = {
  monthly: { label: "month", perYear: 12 },
  quarterly: { label: "quarter", perYear: 4 },
  semiannual: { label: "6 months", perYear: 2 },
  annual: { label: "year", perYear: 1 },
};

/** Plan visits happen once per calendar quarter, so a service can be done 1-4 times a year. */
export const MAX_TIMES_PER_YEAR = 4;

const num = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
export const toCents = (dollars) => Math.round(num(dollars) * 100);
export const fromCents = (cents) => Math.round(num(cents)) / 100;

/** One line's price in cents: quantity x unit price, never below the minimum charge. */
export function lineCents(item) {
  const qty = Math.max(0, num(item?.quantity, 1));
  const raw = Math.round(qty * toCents(item?.unit_price));
  return Math.max(raw, toCents(item?.minimum));
}

const MEASURED_UNITS = ["sqft", "linear_ft"];

/**
 * A price book service's prices. One service can have any mix of a flat price
 * (flat, per item or per hour), a measured rate (per sq ft or per linear ft)
 * and a minimum, or no price at all. Rule ("flat unless measured"): the flat
 * price is used until the job is measured, then size x rate; the minimum
 * always applies. Older rows saved with unit sqft/linear_ft keep their rate in
 * base_price_cents and have no flat price.
 */
export function servicePricing(service) {
  const unit = service?.unit || "flat";
  const base = Math.max(0, Math.round(num(service?.base_price_cents)));
  const minimumCents = Math.max(0, Math.round(num(service?.minimum_cents)));
  const legacyRate = MEASURED_UNITS.includes(unit);
  const ownRate = MEASURED_UNITS.includes(service?.measured_unit) && num(service?.measured_price_cents) > 0;
  if (ownRate)
    return {
      flatCents: legacyRate ? 0 : base,
      flatUnit: legacyRate ? "flat" : unit,
      rateCents: Math.round(num(service.measured_price_cents)),
      rateUnit: service.measured_unit,
      minimumCents,
    };
  if (legacyRate) return { flatCents: 0, flatUnit: "flat", rateCents: base, rateUnit: unit, minimumCents };
  return { flatCents: base, flatUnit: unit, rateCents: 0, rateUnit: null, minimumCents };
}

/** Short price text for a service, e.g. "$300 or $0.25 / sq ft". */
export function servicePriceText(service, money = formatMoney) {
  const p = servicePricing(service);
  const parts = [];
  if (p.flatCents) parts.push(`${money(p.flatCents)}${p.flatUnit !== "flat" ? ` / ${UNITS[p.flatUnit]?.short || p.flatUnit}` : ""}`);
  if (p.rateCents) parts.push(`${money(p.rateCents)} / ${UNITS[p.rateUnit].short}`);
  return parts.join(" or ");
}

export const timesPerYear = (item) =>
  Math.min(MAX_TIMES_PER_YEAR, Math.max(1, Math.round(num(item?.times_per_year, 1))));

/** Which quarters (1-4) a service is done in, spread evenly through the year. */
export function quartersFor(times) {
  return { 1: [1], 2: [1, 3], 3: [1, 2, 3], 4: [1, 2, 3, 4] }[Math.min(4, Math.max(1, Math.round(num(times, 1))))];
}

/**
 * Totals for a one-time option.
 * chosenOptional: ids of optional add-ons the customer ticked (or null for
 * "none ticked"). Optional add-ons that were not chosen are left out.
 */
export function oneTimeTotals(option, taxRatePercent = 0, chosenOptional = null) {
  const picked = new Set(chosenOptional || []);
  const lines = (option?.items || [])
    .filter((item) => !item.optional || picked.has(item.id))
    .map((item) => ({ ...item, cents: lineCents(item) }));
  const subtotal = lines.reduce((s, l) => s + l.cents, 0);
  const discount = Math.min(subtotal, Math.max(0, toCents(option?.discount)));
  const taxableRaw = lines.filter((l) => l.taxable).reduce((s, l) => s + l.cents, 0);
  // The discount lowers the taxed amount in proportion to the taxable share.
  const taxable = subtotal ? Math.round(taxableRaw - (discount * taxableRaw) / subtotal) : 0;
  const tax = Math.round((Math.max(0, taxable) * Math.max(0, num(taxRatePercent))) / 100);
  return {
    lines,
    subtotal,
    discount,
    tax,
    total: subtotal - discount + tax,
  };
}

/**
 * Totals for a service plan option: each service with how many times a year
 * it is done, what that would cost booked one time, the plan price and the
 * yearly savings.
 */
export function planTotals(option, defaults = {}) {
  const frequency = FREQUENCIES[option?.billing_frequency] ? option.billing_frequency : "monthly";
  const perYear = FREQUENCIES[frequency].perYear;
  const discountPercent = Math.min(
    90,
    Math.max(0, num(option?.plan_discount_percent ?? defaults.plan_discount_percent ?? 0)),
  );
  const lines = (option?.items || []).map((item) => {
    const visitCents = lineCents(item);
    const times = timesPerYear(item);
    return { ...item, cents: visitCents, times, yearCents: visitCents * times, quarters: quartersFor(times) };
  });
  const pricedYear = lines.reduce((s, l) => s + l.yearCents, 0);
  // A home-size value (what a home this size typically pays to book all of it
  // one time) wins over adding up the service prices, so a company with no
  // price book still shows the customer what the plan is worth.
  const sizeValue = toCents(option?.value_year);
  const valueFromSize = sizeValue > 0;
  const oneTimeYear = valueFromSize ? sizeValue : pricedYear;
  const override = option?.price_override;
  const hasOverride = override !== null && override !== undefined && override !== "" && num(override) > 0;
  const periodCents = hasOverride
    ? toCents(override)
    : Math.round((oneTimeYear * (1 - discountPercent / 100)) / perYear);
  const planYear = periodCents * perYear;
  // Months paid up front with the first payment (part of the yearly price,
  // not on top of it). Only for monthly billing.
  const prepayMonths = frequency === "monthly" ? Math.min(12, Math.max(0, Math.round(num(option?.prepay_months)))) : 0;
  const setup = prepayMonths ? periodCents * prepayMonths : Math.max(0, toCents(option?.setup_amount));
  // A setup fee is extra money; a prepayment is already in the yearly price.
  const extra = prepayMonths ? 0 : setup;
  return {
    lines,
    frequency,
    perYear,
    pricedYear,
    valueFromSize,
    discountPercent,
    oneTimeYear,
    periodCents,
    planYear,
    setup,
    prepayMonths,
    firstPaymentCents: setup,
    savingsYear: Math.max(0, oneTimeYear - planYear - extra),
    monthlyCents: Math.round(planYear / 12),
    visitsPerYear: lines.reduce((m, l) => Math.max(m, l.times), 0),
  };
}

/**
 * Plan price by home size. A tier is { min, max, monthly, value } in square
 * feet and dollars; max null means "and up", monthly null means "quote
 * needed", value is what a home this size typically pays a year to book every
 * plan service one time (null when not set).
 */
export const DEFAULT_SIZE_TIERS = [
  { min: 0, max: 1999, monthly: 180, value: 5168 },
  { min: 2000, max: 2499, monthly: 200, value: 6276 },
  { min: 2500, max: 2999, monthly: 220, value: 7403 },
  { min: 3000, max: 3499, monthly: 240, value: 8651 },
  { min: 3500, max: 3999, monthly: 260, value: 9746 },
  { min: 4000, max: 4499, monthly: 280, value: 10890 },
  { min: 4500, max: null, monthly: null, value: 12389 },
];

/** What a plan includes when a company hasn't set its own list, with times a year. */
export const DEFAULT_PLAN_SERVICES = [
  { name: "Roof softwash", times_per_year: 1 },
  { name: "Roof preservation", times_per_year: 1 },
  { name: "Gutter brightening", times_per_year: 2 },
  { name: "Inside gutter cleaning", times_per_year: 2 },
  { name: "House washing", times_per_year: 2 },
  { name: "Re-apply protective coating", times_per_year: 2 },
  { name: "Screened porch/deck", times_per_year: 1 },
  { name: "Exterior floor wash", times_per_year: 4 },
  { name: "Garbage can cleaning", times_per_year: 4 },
  { name: "Walls and/or fence cleaning", times_per_year: 1 },
  { name: "Outdoor upholstery cleaning", times_per_year: 1 },
];

const blank = (v) => v === null || v === undefined || v === "";

/** Tiers sorted by size, with numbers cleaned up. Bad rows are dropped. */
export function cleanTiers(tiers) {
  return (Array.isArray(tiers) ? tiers : [])
    .map((t) => ({
      min: Math.max(0, Math.round(num(t?.min))),
      max: blank(t?.max) ? null : Math.round(num(t.max)),
      monthly: blank(t?.monthly) || num(t.monthly) <= 0 ? null : Math.round(num(t.monthly) * 100) / 100,
      value: blank(t?.value) || num(t.value) <= 0 ? null : Math.round(num(t.value) * 100) / 100,
    }))
    .filter((t) => t.max === null || t.max >= t.min)
    .sort((a, b) => a.min - b.min);
}

/**
 * Size charts saved before tiers had a one-time value get the standard values
 * for matching size ranges. A chart that has any value key is left alone.
 */
export function withDefaultValues(tiers) {
  if (!Array.isArray(tiers) || tiers.some((t) => t && "value" in t)) return tiers;
  return tiers.map((t) => {
    const match = DEFAULT_SIZE_TIERS.find(
      (d) => d.min === Math.round(num(t?.min)) && (d.max === null ? blank(t?.max) : d.max === Math.round(num(t?.max))),
    );
    return { ...t, value: match ? match.value : null };
  });
}

/** The tier a home falls in, or null when the size is unknown or no tier covers it. */
export function tierFor(squareFeet, tiers) {
  const size = num(squareFeet, NaN);
  if (!Number.isFinite(size) || size <= 0) return null;
  return cleanTiers(tiers).find((t) => size >= t.min && (t.max === null || size <= t.max)) || null;
}

/** "2,000–2,499 sq ft", "Under 2,000 sq ft" or "4,500 sq ft and up". */
export function tierLabel(tier) {
  if (!tier) return "";
  const n = (v) => Number(v).toLocaleString("en-US");
  if (tier.max === null) return `${n(tier.min)} sq ft and up`;
  if (tier.min <= 0) return `Under ${n(tier.max + 1)} sq ft`;
  return `${n(tier.min)}–${n(tier.max)} sq ft`;
}

/** The agreement service schedule for a plan option: { "Service name": [quarters] }. */
export function planSchedule(option) {
  const schedule = {};
  for (const item of option?.items || []) {
    const name = String(item?.name || "").trim();
    if (!name) continue;
    const quarters = quartersFor(timesPerYear(item));
    schedule[name] = [...new Set([...(schedule[name] || []), ...quarters])].sort();
  }
  return schedule;
}

/** Totals for an invoice's stored line items. */
export function invoiceTotals(items = [], taxRatePercent = 0, discount = 0) {
  return oneTimeTotals({ items: items.map((i) => ({ ...i, optional: false })), discount }, taxRatePercent);
}

/** Why an estimate can't be sent yet, or "" when it's ready. */
export function estimateProblem(estimate) {
  const options = estimate?.options || [];
  if (!estimate?.member_id) return "Choose a customer.";
  if (!options.length) return "Add at least one option.";
  for (const [i, option] of options.entries()) {
    const label = option.name?.trim() || `Option ${i + 1}`;
    if (!option.name?.trim()) return `Give option ${i + 1} a name.`;
    const items = (option.items || []).filter((x) => String(x.name || "").trim());
    if (!items.length) return `${label} has no services.`;
    if (items.some((x) => num(x.unit_price) < 0 || num(x.quantity, 1) < 0)) return `${label} has a negative price or quantity.`;
    if (option.kind === "plan") {
      if (planTotals(option).periodCents <= 0) return `${label} needs a plan price above $0.`;
    } else if (oneTimeTotals(option).subtotal <= 0) return `${label} needs a price above $0.`;
  }
  return "";
}

/** Estimate status shown to people: a sent estimate past its date shows as expired. */
export function estimateShownStatus(estimate, today = new Date().toISOString().slice(0, 10)) {
  const status = String(estimate?.status || "draft");
  if (["sent", "viewed"].includes(status) && estimate?.valid_until && String(estimate.valid_until) < today) return "expired";
  return status;
}

/** Invoice status shown to people: an unpaid invoice past its due date is overdue. */
export function invoiceShownStatus(invoice, today = new Date().toISOString().slice(0, 10)) {
  const status = String(invoice?.status || "draft");
  if (["sent", "viewed"].includes(status) && invoice?.due_date && String(invoice.due_date) < today) return "overdue";
  return status;
}

/** Amount still owed on an invoice, in cents. */
export const balanceCents = (invoice) =>
  Math.max(0, toCents(invoice?.total) - toCents(invoice?.amount_paid));

export const formatMoney = (cents) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(fromCents(cents));

/**
 * Card fee ("surcharge") rules. Each company picks a percent in Settings
 * (0 = off, at most MAX_CARD_FEE_PERCENT because card networks cap it).
 * Plan members never pay it: their subscriptions are never surcharged and
 * neither are their invoices. Only one-time customers paying an invoice by
 * card do. Cash and check never pay it.
 */
export const MAX_CARD_FEE_PERCENT = 3;

export const cardFeePercent = (settings) =>
  Math.min(MAX_CARD_FEE_PERCENT, Math.max(0, Math.round(num(settings?.card_fee_percent) * 100) / 100));

/** True when this person is a one-time customer, not a plan member. */
export const isOneTimeCustomer = (member) => member?.customer_type === "one_time";

/** The fee percent that applies to paying this invoice by card (0 = none). */
export function invoiceCardFeePercent(settings, invoice, member) {
  if (invoice?.agreement_id || !isOneTimeCustomer(member)) return 0;
  return cardFeePercent(settings);
}

/** The card fee in cents on an amount owed. */
export const cardFeeCents = (owedCents, percent) =>
  Math.max(0, Math.round((Math.max(0, num(owedCents)) * Math.min(MAX_CARD_FEE_PERCENT, Math.max(0, num(percent)))) / 100));

/**
 * Deposits on one-time work. An estimate can ask for a deposit to book:
 * a percent of the option the customer picks, or a fixed dollar amount
 * (never more than the option's total). Plan options never take a deposit:
 * their first payment already covers the first visit.
 *
 *   deposit_type: "none" | "percent" | "fixed"
 *   deposit_value: the percent (0-100) or the dollars
 */
export const DEPOSIT_TYPES = ["none", "percent", "fixed"];

export function cleanDeposit(source) {
  const type = DEPOSIT_TYPES.includes(source?.deposit_type) ? source.deposit_type : "none";
  const value = Math.max(0, num(source?.deposit_value));
  if (type === "percent") return { deposit_type: value > 0 ? "percent" : "none", deposit_value: value > 0 ? Math.min(100, value) : 0 };
  if (type === "fixed") return { deposit_type: value > 0 ? "fixed" : "none", deposit_value: value > 0 ? fromCents(toCents(value)) : 0 };
  return { deposit_type: "none", deposit_value: 0 };
}

/** The deposit in cents on a one-time total (0 = no deposit). */
export function depositCents(source, totalCents) {
  const total = Math.max(0, Math.round(num(totalCents)));
  const d = cleanDeposit(source);
  if (!total || d.deposit_type === "none") return 0;
  if (d.deposit_type === "percent") return Math.min(total, Math.round((total * d.deposit_value) / 100));
  return Math.min(total, toCents(d.deposit_value));
}

/** "25%" or "$100" (or "" when there's no deposit). */
export function depositLabel(source) {
  const d = cleanDeposit(source);
  if (d.deposit_type === "percent") return `${d.deposit_value}%`;
  if (d.deposit_type === "fixed") return formatMoney(toCents(d.deposit_value)).replace(/\.00$/, "");
  return "";
}

/** A company's default deposit for new estimates (percent, 0 = none). */
export const defaultDeposit = (settings) => cleanDeposit({ deposit_type: "percent", deposit_value: settings?.deposit_percent });

/** What is still owed on a job's deposit, in cents. */
export const depositOwedCents = (job) => Math.max(0, toCents(job?.deposit_due) - toCents(job?.deposit_paid));
