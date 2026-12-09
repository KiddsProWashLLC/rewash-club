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
  const oneTimeYear = lines.reduce((s, l) => s + l.yearCents, 0);
  const override = option?.price_override;
  const hasOverride = override !== null && override !== undefined && override !== "" && num(override) > 0;
  const periodCents = hasOverride
    ? toCents(override)
    : Math.round((oneTimeYear * (1 - discountPercent / 100)) / perYear);
  const planYear = periodCents * perYear;
  const setup = Math.max(0, toCents(option?.setup_amount));
  return {
    lines,
    frequency,
    perYear,
    discountPercent,
    oneTimeYear,
    periodCents,
    planYear,
    setup,
    savingsYear: Math.max(0, oneTimeYear - planYear - setup),
    monthlyCents: Math.round(planYear / 12),
    visitsPerYear: lines.reduce((m, l) => Math.max(m, l.times), 0),
  };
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
