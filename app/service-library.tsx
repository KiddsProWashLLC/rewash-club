"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Settings > Price book: the company's services and prices (used by plans,
// estimates, one-time jobs and invoices), plus the defaults for estimates,
// service plan pricing and invoices.
import { useEffect, useRef, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { cardFeeCents, cardFeePercent, cleanTiers, MAX_CARD_FEE_PERCENT, DEFAULT_PLAN_SERVICES, DEFAULT_SIZE_TIERS, formatMoney, withDefaultValues, MAX_TIMES_PER_YEAR, servicePricing, servicePriceText, tierLabel, UNITS, type Unit } from "../supabase/functions/_shared/sales-math.mjs";
import { DEFAULT_MEASURE_TYPES, measuredRate, measureTypesFrom, namesMatch, type MeasureKind, type MeasureType } from "./measure-math";
import "./sales.css";
import { FollowupSettingsCard } from "./followup-settings";

export type CatalogService = {
  id: string;
  name: string;
  description: string | null;
  base_price_cents: number;
  active: boolean;
  category?: string | null;
  unit?: Unit;
  minimum_cents?: number;
  /** Optional per sq ft / per linear ft rate next to the flat price (SQL 20261225100000). */
  measured_price_cents?: number | null;
  measured_unit?: "sqft" | "linear_ft" | null;
  taxable?: boolean;
  sort_order?: number;
};

type SizeUnit = "sqft" | "linear_ft";
const blank = {
  id: "",
  name: "",
  description: "",
  price: "",
  category: "",
  unit: "flat" as Unit,
  rate: "",
  rateUnit: "sqft" as SizeUnit,
  minimum: "",
  taxable: false,
  active: true,
};
const FLAT_UNITS: Unit[] = ["flat", "each", "hour"];
const MEASURED_SQL = "supabase/migrations/20261225100000_service_measured_price.sql";
const missingColumn = (e: any) => Boolean(e && /column|schema cache/i.test(e.message || ""));
const SQL_NOTE =
  "Pricing units, minimums and tax need the one-time jobs database update (supabase/migrations/20261216100000_estimates_jobs_invoices.sql). Until it's run, only the name, description and flat price are saved.";

/** Which part of the price book setup to show: each is its own settings page. Leave out to show all of it. */
export type PriceBookPart = "services" | "plan-prices" | "measuring" | "sales" | "followups";
export default function ServiceLibrary({ organizationId, showToast, onChange, part }: { organizationId: string; showToast: (s: string) => void; onChange: (rows: CatalogService[]) => void; part?: PriceBookPart }) {
  const shows = (p: PriceBookPart) => !part || part === p;
  const [rows, setRows] = useState<CatalogService[]>([]),
    [form, setForm] = useState({ ...blank }),
    [saving, setSaving] = useState(false),
    [filter, setFilter] = useState("all"),
    [oldSchema, setOldSchema] = useState(false);
  const load = async () => {
    const { data, error } = await db.from("organization_service_catalog").select("*").eq("organization_id", organizationId).order("name");
    if (error) return showToast("Price book could not be loaded.");
    const next = ((data || []) as CatalogService[]).sort(
      (a, b) => String(a.category || "~").localeCompare(String(b.category || "~")) || (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name),
    );
    setOldSchema(Boolean(next.length && !("unit" in next[0])));
    setRows(next);
    onChange(next);
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (organizationId) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);
  const set = (changes: Partial<typeof blank>) => setForm((f) => ({ ...f, ...changes }));
  const save = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    // Any mix of flat price, size rate and minimum (or none). A rate on its own is
    // saved the original way (unit sq ft / linear ft), so it works before the SQL update.
    const flat = Math.round((Number(form.price) || 0) * 100),
      rate = Math.round((Number(form.rate) || 0) * 100);
    const rateOnly = rate > 0 && flat === 0;
    const before = rows.find((r) => r.id === form.id);
    const both = rate > 0 && flat > 0;
    const measured = both || before?.measured_unit ? { measured_price_cents: both ? rate : null, measured_unit: both ? form.rateUnit : null } : {};
    const basic = {
      organization_id: organizationId,
      name: form.name.trim(),
      description: form.description.trim() || null,
      base_price_cents: rateOnly ? rate : flat,
    };
    const full = {
      ...basic,
      ...measured,
      category: form.category.trim() || null,
      unit: rateOnly ? form.rateUnit : FLAT_UNITS.includes(form.unit) ? form.unit : "flat",
      minimum_cents: Math.round((Number(form.minimum) || 0) * 100),
      taxable: form.taxable,
      active: form.active,
      updated_at: new Date().toISOString(),
    };
    let { error } = form.id
      ? await db.from("organization_service_catalog").update(full).eq("id", form.id)
      : await db.from("organization_service_catalog").insert(full);
    if (error && /measured_/.test(error.message || "")) {
      setSaving(false);
      return showToast(`A flat price and a per ${form.rateUnit === "sqft" ? "sq ft" : "linear ft"} price together need a database update: run ${MEASURED_SQL} in Supabase.`);
    }
    if (missingColumn(error)) {
      setOldSchema(true);
      ({ error } = form.id
        ? await db.from("organization_service_catalog").update(basic).eq("id", form.id)
        : await db.from("organization_service_catalog").insert(basic));
    }
    setSaving(false);
    if (error) return showToast(error.code === "23505" ? "That service is already in your price book." : `Service could not be saved: ${error.message}`);
    showToast(form.id ? "Service updated." : "Service added to the price book.");
    setForm({ ...blank, category: form.category });
    await load();
  };
  // On phones the form sits below the list, so Edit has to bring it into view
  // (before, tapping Edit changed the form off screen and looked like nothing happened).
  const formRef = useRef<HTMLElement>(null);
  const showForm = () =>
    setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 30);
  const edit = (row: CatalogService) => {
    showForm();
    const p = servicePricing(row);
    setForm({
      id: row.id,
      name: row.name,
      description: row.description || "",
      price: p.flatCents ? String(p.flatCents / 100) : "",
      category: row.category || "",
      unit: p.flatUnit,
      rate: p.rateCents ? String(p.rateCents / 100) : "",
      rateUnit: p.rateUnit || "sqft",
      minimum: p.minimumCents ? String(p.minimumCents / 100) : "",
      taxable: Boolean(row.taxable),
      active: row.active !== false,
    });
  };
  const remove = async (row: CatalogService) => {
    if (!window.confirm(`Remove ${row.name} from the price book? Existing plans, estimates and invoices will not change.`)) return;
    const { error } = await db.from("organization_service_catalog").delete().eq("id", row.id);
    if (error) return showToast("Service could not be removed.");
    showToast("Service removed. Existing plans, estimates and invoices were kept.");
    if (form.id === row.id) setForm({ ...blank });
    await load();
  };
  const suggest = (name: string, description: string, unit: Unit = "flat") => {
    showForm();
    setForm(unit === "sqft" || unit === "linear_ft" ? { ...blank, name, description, rateUnit: unit } : { ...blank, name, description, unit });
  };
  const categories = [...new Set(rows.map((r) => r.category).filter(Boolean))] as string[];
  const shown = rows.filter((r) => filter === "all" || (filter === "none" ? !r.category : r.category === filter));
  const priceText = (r: CatalogService) => servicePriceText(r) || "No price";
  return (
    <div className="sales-settings">
      {shows("services") && <div className="ds-grid-2 ds-library">
        <section className="ds-card">
          <div className="ds-card-head">
            <h2>Your services</h2>
            <span className="ds-card-meta">{rows.length} saved</span>
          </div>
          {categories.length > 0 && (
            <div className="ds-toolbar">
              <select aria-label="Category" value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="all">All categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
                <option value="none">No category</option>
              </select>
            </div>
          )}
          {rows.length ? (
            <div className="ds-table-wrap">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>Service</th>
                    <th className="ds-num">Price</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => (
                    <tr key={row.id} className={row.active === false ? "sales-muted" : ""}>
                      <td>
                        <b>{row.name}</b>
                        <span className="ds-cell-sub sales-pre">
                          {[row.category, row.description || "No description", row.taxable ? "Taxable" : "", row.active === false ? "Hidden" : ""]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </td>
                      <td className="ds-num">
                        {priceText(row)}
                        {row.minimum_cents ? <span className="ds-cell-sub">Min {formatMoney(row.minimum_cents)}</span> : null}
                      </td>
                      <td style={{ width: 88, whiteSpace: "nowrap" }}>
                        <button className="ds-btn ds-btn-sm ds-btn-ghost" aria-label={`Edit ${row.name}`} onClick={() => edit(row)}>
                          Edit
                        </button>
                        <button className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn" aria-label={`Remove ${row.name}`} onClick={() => remove(row)}>
                          <Icon name="close" size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="ds-empty-state">
              <b>No services yet</b>
              <br />
              Start with a common one:
              <div className="ds-chips" style={{ justifyContent: "center", marginTop: 12 }}>
                {(
                  [
                    ["House wash", "Soft wash for exterior siding and trim", "flat"],
                    ["Window cleaning", "Exterior window cleaning", "each"],
                    ["Driveway cleaning", "Surface clean of the driveway", "sqft"],
                    ["Gutter cleaning", "Inside gutter cleaning and debris removal", "linear_ft"],
                  ] as const
                ).map(([n, c, u]) => (
                  <button key={n} className="ds-btn ds-btn-sm" onClick={() => suggest(n, c, u)}>
                    <Icon name="plus" size={14} />
                    {n}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
        <section className="ds-card sales-service-form" ref={formRef}>
          <div className="ds-card-head">
            <h2>{form.id ? `Edit ${form.name || "service"}` : "Add a service"}</h2>
          </div>
          <div className="ds-card-body">
            <p className="ds-note" style={{ marginBottom: 14 }}>
              Save a service once, then add it to estimates, one-time jobs, invoices and plans. Every price is optional: fill in a flat price, a
              price per sq ft (or linear ft), a minimum, any mix of them, or none. With both, the flat price is used until the job is measured,
              then size × rate. The minimum always applies.
            </p>
            {oldSchema && <p className="sales-warn">{SQL_NOTE}</p>}
            <div className="ds-form-grid">
              <label className="ds-field wide">
                Service name
                <input placeholder="e.g. Driveway cleaning" value={form.name} onChange={(e) => set({ name: e.target.value })} />
              </label>
              <label className="ds-field wide">
                Description
                <textarea
                  rows={5}
                  placeholder="What the customer sees. Press Enter for a new line or paragraph."
                  value={form.description}
                  onChange={(e) => set({ description: e.target.value })}
                />
              </label>
              <label className="ds-field wide">
                Category
                <input list="sales-categories" placeholder="e.g. Flatwork" value={form.category} onChange={(e) => set({ category: e.target.value })} />
                <datalist id="sales-categories">
                  {categories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </label>
              <p className="ds-field wide sales-price-head">
                <b>Prices</b> <span className="ds-note">All optional. Fill in any or none.</span>
              </p>
              <label className="ds-field">
                {form.rateUnit === "sqft" ? "Price per sq ft ($)" : "Price per linear ft ($)"}
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  placeholder={form.rateUnit === "sqft" ? "e.g. 0.15" : "e.g. 2.00"}
                  value={form.rate}
                  onChange={(e) => set({ rate: e.target.value })}
                />
              </label>
              <label className="ds-field">
                Priced by
                <select value={form.rateUnit} onChange={(e) => set({ rateUnit: e.target.value as SizeUnit })}>
                  <option value="sqft">Square feet</option>
                  <option value="linear_ft">Linear feet</option>
                </select>
              </label>
              <p className="ds-note wide sales-price-hint">
                {form.rateUnit === "sqft" ? "Square feet" : "Linear feet"} aren&apos;t entered here. Each customer&apos;s size comes from the home size on the estimate or
                from measuring on satellite, and the app works out the price.
                {Number(form.rate) > 0
                  ? ` Example: ${form.rateUnit === "sqft" ? "2,500 sq ft" : "150 ft"} × $${form.rate} = ${formatMoney(Math.round((form.rateUnit === "sqft" ? 2500 : 150) * Number(form.rate) * 100))}.`
                  : ""}
              </p>
              <label className="ds-field">
                Flat price ($)
                <input type="number" min="0" step="0.01" inputMode="decimal" placeholder="None" value={form.price} onChange={(e) => set({ price: e.target.value })} />
              </label>
              <label className="ds-field">
                Flat price is
                <select value={FLAT_UNITS.includes(form.unit) ? form.unit : "flat"} onChange={(e) => set({ unit: e.target.value as Unit })}>
                  {FLAT_UNITS.map((k) => (
                    <option key={k} value={k}>
                      {k === "flat" ? "For the job" : UNITS[k].label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ds-field">
                Minimum charge ($)
                <input type="number" min="0" step="0.01" inputMode="decimal" placeholder="None" value={form.minimum} onChange={(e) => set({ minimum: e.target.value })} />
              </label>
              <label className="ds-check">
                <input type="checkbox" checked={form.taxable} onChange={(e) => set({ taxable: e.target.checked })} />
                Charge sales tax on this service
              </label>
              <label className="ds-check">
                <input type="checkbox" checked={form.active} onChange={(e) => set({ active: e.target.checked })} />
                Show it when building estimates
              </label>
            </div>
            <div className="ds-form-actions">
              {form.id && (
                <button className="ds-btn" onClick={() => setForm({ ...blank })}>
                  Cancel
                </button>
              )}
              <button className="ds-btn ds-btn-primary" disabled={saving || !form.name.trim()} onClick={save}>
                {saving ? "Saving…" : form.id ? "Save changes" : "Add to price book"}
              </button>
            </div>
          </div>
        </section>
      </div>}
      {shows("plan-prices") && <PlanSizePricing organizationId={organizationId} showToast={showToast} services={rows.map((r) => r.name)} />}
      {shows("measuring") && <MeasureTypesSettings organizationId={organizationId} showToast={showToast} services={rows.filter((r) => r.active !== false)} />}
      {shows("sales") && <SalesDefaults organizationId={organizationId} showToast={showToast} />}
      {shows("followups") && <FollowupSettingsCard organizationId={organizationId} showToast={showToast} />}
    </div>
  );
}

/** Defaults for estimates, service plan pricing and invoices. */
function SalesDefaults({ organizationId, showToast }: { organizationId: string; showToast: (s: string) => void }) {
  const [form, setForm] = useState<any>(null),
    [missing, setMissing] = useState(false),
    [feeMissing, setFeeMissing] = useState(false),
    [depositMissing, setDepositMissing] = useState(false),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    db.from("organization_sales_settings")
      .select("*")
      .eq("organization_id", organizationId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) setMissing(true);
        // A saved row without the column means the card fee database update hasn't run.
        setFeeMissing(Boolean(data) && !("card_fee_percent" in data));
        setDepositMissing(Boolean(data) && !("deposit_percent" in data));
        setForm({
          plan_discount_percent: 20,
          plan_billing_frequency: "monthly",
          tax_rate: 0,
          estimate_valid_days: 30,
          invoice_due_days: 7,
          auto_send_invoices: false,
          estimate_message: "",
          invoice_message: "",
          card_fee_percent: 0,
          deposit_percent: 0,
          estimate_terms: "",
          invoice_terms: "",
          ...(data || {}),
        });
      });
  }, [organizationId]);
  if (!form) return null;
  const set = (k: string, v: unknown) => setForm((f: any) => ({ ...f, [k]: v }));
  const save = async () => {
    setSaving(true);
    const terms = {
      estimate_terms: String(form.estimate_terms || "").trim() || null,
      invoice_terms: String(form.invoice_terms || "").trim() || null,
    };
    const upsert = (extra: Record<string, unknown>) => db.from("organization_sales_settings").upsert(
      {
        ...extra,
        organization_id: organizationId,
        plan_discount_percent: Math.min(90, Math.max(0, Number(form.plan_discount_percent) || 0)),
        plan_billing_frequency: form.plan_billing_frequency,
        tax_rate: Math.min(30, Math.max(0, Number(form.tax_rate) || 0)),
        estimate_valid_days: Math.max(1, Math.round(Number(form.estimate_valid_days) || 30)),
        invoice_due_days: Math.max(0, Math.round(Number(form.invoice_due_days) || 0)),
        auto_send_invoices: Boolean(form.auto_send_invoices),
        estimate_message: String(form.estimate_message || "").trim() || null,
        invoice_message: String(form.invoice_message || "").trim() || null,
        ...(feeMissing ? {} : { card_fee_percent: cardFeePercent(form) }),
        ...(depositMissing ? {} : { deposit_percent: Math.min(100, Math.max(0, Math.round((Number(form.deposit_percent) || 0) * 100) / 100)) }),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id" },
    );
    let { error } = await upsert(terms);
    let termsMissing = false;
    if (error && /terms/.test(error.message || "")) {
      termsMissing = true;
      ({ error } = await upsert({}));
    }
    setSaving(false);
    if (error)
      return showToast(
        /card_fee_percent/.test(error.message || "")
          ? "The card fee needs a quick database update first: run supabase/migrations/20261230100000_card_fee.sql in Supabase, then save again."
          : /deposit_percent/.test(error.message || "")
            ? "Deposits need a quick database update first: run supabase/migrations/20270106100000_estimate_deposits.sql in Supabase, then save again."
            : `Settings could not be saved: ${error.message}`,
      );
    showToast(
      termsMissing
        ? "Saved, but default terms need the database update (supabase/migrations/20261229100000_estimate_invoice_terms.sql)."
        : "Estimate and invoice settings saved.",
    );
  };
  const example = 1800 * (1 - (Number(form.plan_discount_percent) || 0) / 100);
  return (
    <section className="ds-card sales-defaults">
      <div className="ds-card-head">
        <h2>Estimates, plans and invoices</h2>
      </div>
      <div className="ds-card-body">
        {missing && <p className="sales-warn">These settings need the one-time jobs database update (supabase/migrations/20261216100000_estimates_jobs_invoices.sql).</p>}
        <div className="ds-form-grid ds-form-grid-3">
          <label className="ds-field">
            Service plan discount (%)
            <input type="number" min="0" max="90" value={form.plan_discount_percent} onChange={(e) => set("plan_discount_percent", e.target.value)} />
            <small>
              Off the one-time price when a customer picks a plan. Example: services worth $1,800 a year one-time become {formatMoney(Math.round(example * 100))} a year.
            </small>
          </label>
          <label className="ds-field">
            Plan payments
            <select value={form.plan_billing_frequency} onChange={(e) => set("plan_billing_frequency", e.target.value)}>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="semiannual">Twice a year</option>
              <option value="annual">Once a year</option>
            </select>
            <small>How plan options on estimates are billed. You can change it on any estimate.</small>
          </label>
          <label className="ds-field">
            Sales tax (%)
            <input type="number" min="0" max="30" step="0.001" value={form.tax_rate} onChange={(e) => set("tax_rate", e.target.value)} />
            <small>Applied to services marked taxable. Leave 0 if you don&apos;t charge tax.</small>
          </label>
          <label className="ds-field">
            Estimates are good for (days)
            <input type="number" min="1" value={form.estimate_valid_days} onChange={(e) => set("estimate_valid_days", e.target.value)} />
          </label>
          <label className="ds-field">
            Invoices are due in (days)
            <input type="number" min="0" value={form.invoice_due_days} onChange={(e) => set("invoice_due_days", e.target.value)} />
            <small>0 means due on receipt.</small>
          </label>
          <label className="ds-field">
            Card fee on one-time jobs (%)
            <input
              type="number"
              min="0"
              max={MAX_CARD_FEE_PERCENT}
              step="0.1"
              disabled={feeMissing}
              value={form.card_fee_percent ?? 0}
              onChange={(e) => set("card_fee_percent", e.target.value)}
            />
            <small>
              {feeMissing
                ? "Needs the card fee database update (supabase/migrations/20261230100000_card_fee.sql)."
                : cardFeePercent(form)
                  ? `One-time customers paying an invoice by card pay ${cardFeePercent(form)}% more (${formatMoney(cardFeeCents(37500, cardFeePercent(form)))} on a $375 job). Plan members never pay it, and cash or check has no fee. Max ${MAX_CARD_FEE_PERCENT}%.`
                  : `0 = off. Plan members never pay a card fee. Max ${MAX_CARD_FEE_PERCENT}%.`}
            </small>
          </label>
          <label className="ds-field">
            Deposit to book one-time jobs (%)
            <input
              type="number"
              min="0"
              max="100"
              step="1"
              disabled={depositMissing}
              value={form.deposit_percent ?? 0}
              onChange={(e) => set("deposit_percent", e.target.value)}
            />
            <small>
              {depositMissing
                ? "Needs the deposits database update (supabase/migrations/20270106100000_estimate_deposits.sql)."
                : Number(form.deposit_percent) > 0
                  ? `New estimates ask for ${Number(form.deposit_percent)}% by card when the customer approves a one-time option (${formatMoney(Math.round(37500 * Math.min(100, Number(form.deposit_percent)) / 100))} on a $375 job). It comes off the final invoice. You can change it on any estimate. Plans never take a deposit.`
                  : "0 = no deposit. You can still ask for one on any estimate. Plans never take a deposit."}
            </small>
          </label>
          <label className="ds-check sales-check-cell">
            <input type="checkbox" checked={Boolean(form.auto_send_invoices)} onChange={(e) => set("auto_send_invoices", e.target.checked)} />
            Send the invoice automatically when a one-time job is marked done
          </label>
          <label className="ds-field wide">
            Note on every estimate
            <textarea rows={2} placeholder="e.g. Thanks for considering us! All work is fully insured." value={form.estimate_message || ""} onChange={(e) => set("estimate_message", e.target.value)} />
          </label>
          <label className="ds-field wide">
            Note on every invoice
            <textarea rows={2} placeholder="e.g. Thank you for your business!" value={form.invoice_message || ""} onChange={(e) => set("invoice_message", e.target.value)} />
          </label>
          <label className="ds-field wide">
            Terms on every estimate
            <textarea
              rows={5}
              placeholder="e.g. Prices are good for 30 days. We are not responsible for pre-existing damage. Rust and red clay stains may not come off."
              value={form.estimate_terms || ""}
              onChange={(e) => set("estimate_terms", e.target.value)}
            />
            <small>Shown at the bottom of each estimate. You can change them on any one estimate.</small>
          </label>
          <label className="ds-field wide">
            Terms on every invoice
            <textarea
              rows={5}
              placeholder="e.g. Payment is due within 7 days. A $35 fee applies to returned checks."
              value={form.invoice_terms || ""}
              onChange={(e) => set("invoice_terms", e.target.value)}
            />
            <small>Shown at the bottom of each invoice. You can change them on any one invoice.</small>
          </label>
        </div>
        <div className="ds-form-actions st-savebar">
          <button className="ds-btn ds-btn-primary" disabled={saving} onClick={save}>
            {saving ? "Saving…" : "Save settings"}
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * Service plan price by home size, and what the plan includes. Estimates use
 * these to fill in the service plan option from the customer's square footage.
 */
function PlanSizePricing({ organizationId, showToast, services }: { organizationId: string; showToast: (s: string) => void; services: string[] }) {
  type TierRow = { min: string; max: string; monthly: string; value: string };
  const toRows = (tiers: unknown): TierRow[] =>
    cleanTiers(tiers).map((t) => ({ min: String(t.min), max: t.max === null ? "" : String(t.max), monthly: t.monthly === null ? "" : String(t.monthly), value: t.value == null ? "" : String(t.value) }));
  const [tiers, setTiers] = useState<TierRow[] | null>(null),
    [prepay, setPrepay] = useState("3"),
    [included, setIncluded] = useState<{ name: string; times_per_year: number }[]>([]),
    [template, setTemplate] = useState<any>(null),
    [missing, setMissing] = useState(false),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    Promise.all([
      db.from("organization_sales_settings").select("*").eq("organization_id", organizationId).maybeSingle(),
      db.from("organization_templates").select("visit_services").eq("organization_id", organizationId).maybeSingle(),
    ]).then(([{ data, error }, t]) => {
      setMissing(Boolean(error) || (data ? !("plan_size_tiers" in data) : false));
      setTiers(toRows(Array.isArray(data?.plan_size_tiers) ? withDefaultValues(data.plan_size_tiers) : DEFAULT_SIZE_TIERS));
      setPrepay(String(data?.plan_prepay_months ?? 3));
      setIncluded(Array.isArray(data?.plan_services) ? data.plan_services : []);
      setTemplate(t.data?.visit_services || null);
    });
  }, [organizationId]);
  if (!tiers) return null;
  const fromTemplate = () => {
    const counts = new Map<string, { name: string; times_per_year: number }>();
    for (const q of ["1", "2", "3", "4"])
      for (const raw of template?.[q] || []) {
        const name = String(raw || "").trim();
        if (!name) continue;
        const row = counts.get(name.toLowerCase()) || { name, times_per_year: 0 };
        row.times_per_year = Math.min(MAX_TIMES_PER_YEAR, row.times_per_year + 1);
        counts.set(name.toLowerCase(), row);
      }
    return [...counts.values()];
  };
  const templateServices = fromTemplate();
  const setTier = (i: number, k: keyof TierRow, v: string) => setTiers((rows) => rows!.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const months = Math.min(12, Math.max(0, Math.round(Number(prepay) || 0)));
  const save = async () => {
    const clean = cleanTiers(tiers.filter((t) => t.min !== "" || t.max !== "" || t.monthly !== "" || t.value !== ""));
    for (let i = 1; i < clean.length; i++)
      if (clean[i - 1].max === null || clean[i].min <= clean[i - 1].max!)
        return showToast(`The size ranges overlap: ${tierLabel(clean[i - 1])} and ${tierLabel(clean[i])}.`);
    setSaving(true);
    const { error } = await db.from("organization_sales_settings").upsert(
      {
        organization_id: organizationId,
        plan_size_tiers: clean,
        plan_prepay_months: months,
        plan_services: included
          .map((x) => ({ name: x.name.trim(), times_per_year: Math.min(MAX_TIMES_PER_YEAR, Math.max(1, Math.round(Number(x.times_per_year) || 1))) }))
          .filter((x) => x.name),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id" },
    );
    setSaving(false);
    if (error) return showToast(`Plan prices could not be saved: ${error.message}`);
    setTiers(toRows(clean));
    showToast("Plan prices by home size saved.");
  };
  const shown = included.length ? included : templateServices.length ? templateServices : DEFAULT_PLAN_SERVICES;
  return (
    <section className="ds-card sales-defaults sales-size-card">
      <div className="ds-card-head">
        <h2>Service plan prices by home size</h2>
      </div>
      <div className="ds-card-body">
        {missing && (
          <p className="sales-warn">
            Saving these needs the home-size database update (supabase/migrations/20261217100000_plan_size_pricing.sql). Until then estimates use the prices below.
          </p>
        )}
        <p className="ds-note">
          When you add the service plan option to an estimate, it uses the customer&apos;s home size to pick the monthly price. Leave &quot;To&quot; blank for
          &quot;and up&quot;. Leave the price blank for &quot;quote needed&quot;. &quot;One-time value&quot; is what a home that size would typically pay in a year to
          book every plan service one time. Customers see it on the estimate with what they save, so you don&apos;t need a price for every service.
        </p>
        <div className="ds-table-wrap">
          <table className="ds-table sales-size-table">
            <thead>
              <tr>
                <th>From (sq ft)</th>
                <th>To (sq ft)</th>
                <th>Monthly</th>
                <th>First payment</th>
                <th>Per year</th>
                <th>One-time value / year</th>
                <th>They save</th>
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {tiers.map((t, i) => {
                const monthly = Number(t.monthly) || 0;
                return (
                  <tr key={i}>
                    <td>
                      <input aria-label="From square feet" inputMode="numeric" value={t.min} onChange={(e) => setTier(i, "min", e.target.value.replace(/[^\d]/g, ""))} />
                    </td>
                    <td>
                      <input aria-label="To square feet" inputMode="numeric" placeholder="and up" value={t.max} onChange={(e) => setTier(i, "max", e.target.value.replace(/[^\d]/g, ""))} />
                    </td>
                    <td>
                      <input aria-label="Monthly price" inputMode="decimal" placeholder="Quote" value={t.monthly} onChange={(e) => setTier(i, "monthly", e.target.value.replace(/[^\d.]/g, ""))} />
                    </td>
                    <td className="sales-size-calc">{monthly ? formatMoney(Math.round(monthly * 100 * (months || 1))) : "Quote needed"}</td>
                    <td className="sales-size-calc">{monthly ? formatMoney(Math.round(monthly * 1200)) : "–"}</td>
                    <td>
                      <input aria-label="One-time value per year" inputMode="decimal" placeholder="Not set" value={t.value} onChange={(e) => setTier(i, "value", e.target.value.replace(/[^\d.]/g, ""))} />
                    </td>
                    <td className="sales-size-calc">{monthly && Number(t.value) > monthly * 12 ? formatMoney(Math.round((Number(t.value) - monthly * 12) * 100)) : "–"}</td>
                    <td>
                      <button className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn" aria-label="Remove this size" onClick={() => setTiers(tiers.filter((_, j) => j !== i))}>
                        <Icon name="close" size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="sales-size-actions">
          <button
            className="ds-btn ds-btn-sm"
            onClick={() => {
              const last = cleanTiers(tiers).slice(-1)[0];
              const start = last ? (last.max === null ? last.min + 500 : last.max + 1) : 0;
              setTiers([...tiers, { min: String(start), max: "", monthly: "", value: "" }]);
            }}
          >
            <Icon name="plus" size={14} /> Add a size
          </button>
          <button className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => setTiers(toRows(DEFAULT_SIZE_TIERS))}>
            Reset to the standard chart
          </button>
        </div>
        <div className="ds-form-grid ds-form-grid-3" style={{ marginTop: 16 }}>
          <label className="ds-field">
            First payment (months of the price)
            <input type="number" min="0" max="12" value={prepay} onChange={(e) => setPrepay(e.target.value)} />
            <small>
              {months
                ? `The first payment is ${months}× the monthly price. Monthly billing starts the next month.`
                : "0 means no first payment: monthly billing starts when they sign up."}
            </small>
          </label>
        </div>

        <h3 className="sales-section">What the plan includes</h3>
        <p className="ds-note">
          {included.length
            ? "These services fill the plan option on every estimate."
            : templateServices.length
              ? "Using your agreement template's services. Change them here to set a different list for estimates."
              : "Starting list of what every plan includes. Change it, then Save."}
        </p>
        <div className="sales-included">
          {shown.map((x, i) => (
            <div className="sales-included-row" key={i}>
              <input
                aria-label="Service"
                list="plan-service-names"
                value={x.name}
                onChange={(e) => setIncluded(shown.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))}
              />
              <select
                aria-label="Times a year"
                value={x.times_per_year}
                onChange={(e) => setIncluded(shown.map((r, j) => (j === i ? { ...r, times_per_year: Number(e.target.value) } : r)))}
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n}× a year
                  </option>
                ))}
              </select>
              <button className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn" aria-label={`Remove ${x.name || "service"}`} onClick={() => setIncluded(shown.filter((_, j) => j !== i))}>
                <Icon name="close" size={14} />
              </button>
            </div>
          ))}
          <datalist id="plan-service-names">
            {services.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <div className="sales-size-actions">
            <button className="ds-btn ds-btn-sm" onClick={() => setIncluded([...shown, { name: "", times_per_year: 4 }])}>
              <Icon name="plus" size={14} /> Add a service
            </button>
            {included.length > 0 && templateServices.length > 0 && (
              <button className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => setIncluded([])}>
                Use the agreement template instead
              </button>
            )}
          </div>
        </div>
        <div className="ds-form-actions st-savebar">
          <button className="ds-btn ds-btn-primary" disabled={saving} onClick={save}>
            {saving ? "Saving…" : "Save plan prices"}
          </button>
        </div>
      </div>
    </section>
  );
}


/**
 * What the satellite measuring tool offers: the company's own list of things
 * they measure (areas in sq ft, lines in ft), and which price book service
 * each one suggests a price from. Per-sq-ft pricing is never required.
 */
function MeasureTypesSettings({ organizationId, showToast, services }: { organizationId: string; showToast: (s: string) => void; services: CatalogService[] }) {
  const [rows, setRows] = useState<MeasureType[] | null>(null),
    [missing, setMissing] = useState(false),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    db.from("organization_sales_settings")
      .select("*")
      .eq("organization_id", organizationId)
      .maybeSingle()
      .then(({ data, error }) => {
        setMissing(Boolean(error) || (data ? !("measure_types" in data) : false));
        setRows(measureTypesFrom(data?.measure_types));
      });
  }, [organizationId]);
  if (!rows) return null;
  const setRow = (i: number, changes: Partial<MeasureType>) => setRows((r) => r!.map((x, j) => (j === i ? { ...x, ...changes } : x)));
  const rateOf = (s: CatalogService, kind: MeasureKind) => measuredRate(s, kind === "area" ? "sqft" : "linear_ft");
  const priced = (kind: MeasureKind) => services.filter((s) => rateOf(s, kind) > 0);
  const autoMatch = (t: MeasureType) => priced(t.kind).find((s) => namesMatch(t.name, s.name));
  const save = async (next = rows) => {
    setSaving(true);
    const clean = measureTypesFrom(next.filter((t) => t.name.trim()));
    const { error } = await db
      .from("organization_sales_settings")
      .upsert({ organization_id: organizationId, measure_types: clean, updated_at: new Date().toISOString() }, { onConflict: "organization_id" });
    setSaving(false);
    if (error) return showToast(/measure_types/.test(error.message) ? "Run supabase/migrations/20261224100000_measure_types.sql in Supabase first." : `Not saved: ${error.message}`);
    setRows(clean);
    showToast("Measuring list saved.");
  };
  const anyPriced = services.some((s) => servicePricing(s).rateCents > 0);
  return (
    <section className="ds-card sales-defaults sales-measure-card">
      <div className="ds-card-head">
        <h2>Measuring</h2>
      </div>
      <div className="ds-card-body">
        {missing && <p className="sales-warn">Saving your own list needs a database update (supabase/migrations/20261224100000_measure_types.sql). Until then the built-in list is used.</p>}
        <p className="ds-note">
          What your team can pick when they measure a house on satellite. Add your own, remove what you don&apos;t use. Square footage pricing is optional: if a
          service in your price book is priced per sq ft (or per linear ft), measuring shows a suggested price for it.
          {!anyPriced ? " None of your services are priced that way yet, so no prices are suggested." : ""}
        </p>
        <div className="sales-measure-list">
          {rows.map((t, i) => {
            const auto = autoMatch(t);
            return (
              <div className="sales-measure-row" key={i}>
                <input aria-label="Name" value={t.name} placeholder="e.g. Pool deck" maxLength={60} onChange={(e) => setRow(i, { name: e.target.value })} />
                <select aria-label="Measured as" value={t.kind} onChange={(e) => setRow(i, { kind: e.target.value as MeasureKind, service_id: undefined })}>
                  <option value="area">Area (sq ft)</option>
                  <option value="line">Line (ft)</option>
                </select>
                <select aria-label="Suggest a price from" value={t.service_id || ""} onChange={(e) => setRow(i, { service_id: e.target.value || undefined })}>
                  <option value="">{auto ? `Price: ${auto.name} (matched)` : "Price: match by name"}</option>
                  {priced(t.kind).map((s) => (
                    <option key={s.id} value={s.id}>
                      Price: {s.name} ({formatMoney(rateOf(s, t.kind))} / {t.kind === "area" ? "sq ft" : "ft"})
                    </option>
                  ))}
                  <option value="none">No suggested price</option>
                </select>
                <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn" aria-label={`Remove ${t.name || "row"}`} onClick={() => setRows((r) => r!.filter((_, j) => j !== i))}>
                  <Icon name="close" size={16} />
                </button>
              </div>
            );
          })}
        </div>
        <div className="sales-size-actions">
          <button type="button" className="ds-btn ds-btn-sm" onClick={() => setRows((r) => [...r!, { name: "", kind: "area" }])}>
            <Icon name="plus" size={14} /> Add area
          </button>
          <button type="button" className="ds-btn ds-btn-sm" onClick={() => setRows((r) => [...r!, { name: "", kind: "line" }])}>
            <Icon name="plus" size={14} /> Add line
          </button>
          <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => setRows(DEFAULT_MEASURE_TYPES)}>
            Reset to the built-in list
          </button>
        </div>
        <div className="ds-form-actions st-savebar">
          <button type="button" className="ds-btn ds-btn-primary" disabled={saving} onClick={() => save()}>
            {saving ? "Saving…" : "Save measuring list"}
          </button>
        </div>
      </div>
    </section>
  );
}
