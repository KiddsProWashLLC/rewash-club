"use client";
import { companyTimeZone } from "./company-time.mjs";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Pieces shared by Estimates, Jobs and Invoices: customer picker, line item
// editor, sales settings, and the "send" dialog.
import AddressInput from "./address-input";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { callFunction } from "./payments";
import {
  formatMoney,
  DEFAULT_SIZE_TIERS,
  withDefaultValues,
  lineCents,
  MAX_TIMES_PER_YEAR,
  servicePricing,
  servicePriceText,
  type SizeTier,
  UNITS,
  type EstimateItem,
  type Unit,
} from "../supabase/functions/_shared/sales-math.mjs";
import type { CatalogService } from "./service-library";
import { useMeasurements } from "./property-measure";
import { colorFor, measurementValue, quantityFor, suggestionsFor } from "./measure-math";
import { emptyNewExtras, homeLabel, primaryFirst, saveNewCustomerExtras, useLeadSources } from "./customer-profile";
import "./sales.css";

export const salesCall = <T = any,>(body: Record<string, unknown>) => callFunction<T>("sales-send", body);
export const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
export const money = (dollars: unknown) => formatMoney(Math.round(Number(dollars || 0) * 100));
export const personName = (m: any) => `${m?.first_name || ""} ${m?.last_name || ""}`.trim() || "Customer";
export const shortDate = (iso?: string | null) =>
  iso
    ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : "";
export const todayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: companyTimeZone() });
export const addDays = (key: string, days: number) => {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-CA");
};

export type SalesSettings = {
  plan_discount_percent: number;
  plan_billing_frequency: "monthly" | "quarterly" | "semiannual" | "annual";
  tax_rate: number;
  estimate_valid_days: number;
  invoice_due_days: number;
  auto_send_invoices: boolean;
  estimate_message: string | null;
  invoice_message: string | null;
  /** Default terms printed on every estimate / invoice (needs SQL 20261229100000). */
  estimate_terms: string | null;
  invoice_terms: string | null;
  /** Plan price per home size. */
  plan_size_tiers: SizeTier[];
  /** Months the first plan payment covers (3 = three months up front). */
  plan_prepay_months: number;
  /** What the plan includes: [{ name, times_per_year }]. Empty = the agreement template. */
  plan_services: { name: string; times_per_year: number }[];
};
export const DEFAULT_SALES: SalesSettings = {
  plan_discount_percent: 20,
  plan_billing_frequency: "monthly",
  tax_rate: 0,
  estimate_valid_days: 30,
  invoice_due_days: 7,
  auto_send_invoices: false,
  estimate_message: null,
  invoice_message: null,
  estimate_terms: null,
  invoice_terms: null,
  plan_size_tiers: DEFAULT_SIZE_TIERS,
  plan_prepay_months: 3,
  plan_services: [],
};
export const NEEDS_SQL =
  "One-time jobs need their database update. Run supabase/migrations/20261216100000_estimates_jobs_invoices.sql in Supabase, then refresh.";
export const missingTable = (error: any) =>
  Boolean(error && (error.code === "42P01" || error.code === "PGRST205" || /does not exist|schema cache/i.test(error.message || "")));

export function useSalesSettings(organizationId: string) {
  const [settings, setSettings] = useState<SalesSettings>(DEFAULT_SALES);
  const [needsSql, setNeedsSql] = useState(false);
  // New estimates, jobs and invoices wait for this so they start from the
  // company's tax, terms, note, deposit and due-date defaults.
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!organizationId) return;
    db.from("organization_sales_settings")
      .select("*")
      .eq("organization_id", organizationId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (missingTable(error)) setNeedsSql(true);
        if (data)
          setSettings({
            ...DEFAULT_SALES,
            ...data,
            tax_rate: Number(data.tax_rate),
            plan_discount_percent: Number(data.plan_discount_percent),
            // Before the home-size database update these columns are missing.
            plan_size_tiers: Array.isArray(data.plan_size_tiers) ? withDefaultValues(data.plan_size_tiers) : DEFAULT_SIZE_TIERS,
            plan_prepay_months: data.plan_prepay_months == null ? 3 : Number(data.plan_prepay_months),
            plan_services: Array.isArray(data.plan_services) ? data.plan_services : [],
          });
        setLoaded(true);
      });
  }, [organizationId]);
  return { settings, needsSql, loaded };
}

/**
 * Insert or update an estimate/invoice row. Columns from a newer database
 * update (like terms) are dropped and saved without them if the database
 * doesn't have them yet; missing lists what was left out.
 */
export async function saveSalesRow(table: "estimates" | "invoices", id: string, row: Record<string, unknown>, optional: string[]) {
  const run = (values: Record<string, unknown>) =>
    id ? db.from(table).update(values).eq("id", id).select("id").single() : db.from(table).insert(values).select("id").single();
  let result = await run(row);
  const missing: string[] = [];
  if (result.error && optional.some((k) => (result.error?.message || "").includes(k))) {
    const rest = { ...row };
    for (const k of optional) {
      if (k in rest) missing.push(k);
      delete rest[k];
    }
    result = await run(rest);
  }
  return { ...result, missing };
}

/** The company's public look (what customers see on estimates and invoices). */
export function useOrgBrand(organizationId: string) {
  const [brand, setBrand] = useState<any>(null);
  useEffect(() => {
    if (!organizationId) return;
    db.from("organizations")
      .select("name,slug,program_name,logo_url,primary_color,accent_color,support_email")
      .eq("id", organizationId)
      .maybeSingle()
      .then(({ data }) => setBrand(data || { name: "" }));
  }, [organizationId]);
  return brand;
}

/**
 * Shows the customer's estimate or invoice page inside the app, filled from
 * the editor's draft. Nothing is sent, fetched by link, or marked viewed.
 */
export function PreviewDialog({ kind, payload, onClose, onSend }: { kind: "estimate" | "invoice"; payload: any; onClose: () => void; onSend?: () => void }) {
  const [picked, setWidth] = useState<"phone" | "computer" | null>(null);
  const [src, setSrc] = useState("");
  const [box, setBox] = useState({ w: 0, h: 0 });
  // Until staff pick one, show the size that matches the screen they're on.
  const width = picked || (box.w && box.w < 560 ? "phone" : "computer");
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    sessionStorage.setItem(`rewash:preview:${kind}`, JSON.stringify(payload));
    setSrc(`/${kind}?preview=1&at=${Date.now()}`);
  }, [kind, payload]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // The page is laid out at a real phone (390px) or computer (1200px) width,
  // then scaled down to fit, so both sizes look right on any screen.
  useEffect(() => {
    if (!frame) return;
    const measure = () => setBox({ w: frame.clientWidth, h: frame.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(frame);
    return () => watch.disconnect();
  }, [frame]);
  // Phone: lay the page out at the room there is (up to a 390px phone), never
  // scaled. A scaled iframe on iPhone kept its unscaled width and left a gap on
  // the right, so the page looked off-center. Computer: 1200px, scaled to fit.
  const room = Math.max(0, box.w - (width === "phone" ? 24 : 0));
  const pageWidth = width === "phone" ? Math.min(390, room || 390) : 1200;
  const scale = width === "phone" ? 1 : room ? Math.min(1, room / pageWidth) : 1;
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close preview" onClick={onClose} />
      <div className="ds-modal sales-preview" role="dialog" aria-modal="true" aria-labelledby="sales-preview-title">
        <div className="ds-modal-head sales-preview-head">
          <h2 id="sales-preview-title">Preview: what your customer sees</h2>
          <div className="sales-preview-bar">
            <div className="sales-preview-sizes" role="group" aria-label="Preview size">
              {(["phone", "computer"] as const).map((w) => (
                <button key={w} className={`ds-btn ds-btn-sm ${width === w ? "ds-btn-primary" : "ds-btn-ghost"}`} aria-pressed={width === w} onClick={() => setWidth(w)}>
                  {w === "phone" ? "Phone" : "Computer"}
                </button>
              ))}
            </div>
            {onSend && (
              <button className="ds-btn ds-btn-sm ds-btn-primary" onClick={onSend}>
                <Icon name="inbox" size={14} /> Send
              </button>
            )}
          </div>
          <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn sales-preview-close" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="sales-preview-frame" ref={setFrame}>
          <div
            className={`sales-preview-device is-${width}`}
            style={{ width: pageWidth * scale, height: box.h ? box.h - (width === "phone" ? 24 : 0) : "100%" }}
          >
            {src && (
              <iframe
                title="Customer preview"
                src={src}
                style={{
                  width: pageWidth,
                  minWidth: pageWidth,
                  height: box.h ? (box.h - (width === "phone" ? 24 : 0)) / scale : "100%",
                  transform: scale === 1 ? undefined : `scale(${scale})`,
                }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function useCatalog(organizationId: string) {
  const [catalog, setCatalog] = useState<CatalogService[]>([]);
  useEffect(() => {
    if (!organizationId) return;
    db.from("organization_service_catalog")
      .select("*")
      .eq("organization_id", organizationId)
      .order("sort_order")
      .order("name")
      .then(({ data }) => setCatalog(((data || []) as CatalogService[]).filter((s) => s.active !== false)));
  }, [organizationId]);
  return catalog;
}

/** Everyone in the company, with their first property, for the customer picker. */
export function useCustomers(organizationId: string) {
  const [customers, setCustomers] = useState<any[]>([]);
  const load = async () => {
    const { data } = await db
      .from("members")
      .select("*,properties(*)")
      .eq("organization_id", organizationId)
      .order("last_name");
    // Primary address first, so properties[0] is the one to use by default.
    const rows = primaryFirst(data || []);
    setCustomers(rows);
    return rows;
  };
  useEffect(() => {
    if (organizationId) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);
  return { customers, reload: load };
}

/** Whole square feet from what was typed ("2,350" -> 2350), or null. */
export const parseSquareFeet = (value: unknown) => {
  const n = Math.round(Number(String(value ?? "").replace(/[^\d.]/g, "")));
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Save a home's size. Returns an error message, or "". */
export async function saveSquareFeet(propertyId: string, squareFeet: number | null) {
  if (!propertyId) return "";
  const { error } = await db.from("properties").update({ square_feet: squareFeet }).eq("id", propertyId);
  return error ? error.message : "";
}

/**
 * Mark someone as a one-time customer (kept in Customers, not Members). Fails
 * quietly before the home-size database update adds the column.
 */
export async function markOneTimeCustomer(memberId: string) {
  await db.from("members").update({ customer_type: "one_time" }).eq("id", memberId);
}

export const isOneTime = (m: any) => m?.customer_type === "one_time";
export const kindLabel = (m: any) => (isOneTime(m) ? "Customer" : "Member");

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-10);
const norm = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Someone already on file who looks like the person being added: same email,
 * same 10-digit phone, or same name at the same street address.
 */
export function findExistingPerson(
  people: any[],
  p: { email?: string; phone?: string; first_name?: string; last_name?: string; address?: string },
) {
  const email = norm(p.email),
    phone = digits(p.phone),
    name = norm(`${p.first_name || ""} ${p.last_name || ""}`),
    street = norm(p.address);
  return (
    people.find((m) => email && norm(m.email) === email) ||
    people.find((m) => phone.length === 10 && digits(m.phone) === phone) ||
    people.find(
      (m) =>
        name &&
        street &&
        norm(`${m.first_name || ""} ${m.last_name || ""}`) === name &&
        (m.properties || []).some((h: any) => norm(h.address_line1) === street),
    ) ||
    null
  );
}

/** Measured sizes known for this job (from satellite measuring or the home's size). */
export type KnownSizes = Partial<Record<"sqft" | "linear_ft", number>>;

/**
 * A new estimate line, from a price book service when given. "Flat unless
 * measured": with a measured size and a per sq ft (or per linear ft) rate the
 * line is size x rate, otherwise the flat price. The minimum always applies.
 */
export const newItem = (from?: Partial<CatalogService>, plan = false, sizes: KnownSizes = {}): EstimateItem => {
  const p = from ? servicePricing(from) : null;
  const size = p?.rateUnit ? Number(sizes[p.rateUnit]) || 0 : 0;
  const measured = Boolean(p && p.rateCents && (size > 0 || !p.flatCents));
  return {
    id: uid(),
    catalog_id: from?.id || null,
    name: from?.name || "",
    description: from?.description || "",
    unit: measured ? (p!.rateUnit as Unit) : (p?.flatUnit as Unit) || "flat",
    quantity: measured && size > 0 ? size : 1,
    unit_price: p ? (measured ? p.rateCents : p.flatCents) / 100 : "",
    minimum: p ? p.minimumCents / 100 : 0,
    taxable: Boolean((from as any)?.taxable),
    optional: false,
    ...(plan ? { times_per_year: 1 } : {}),
  };
};

/** Pick an existing customer or add a new one (name, email, phone, address). */
export function CustomerPicker({
  organizationId,
  customers,
  value,
  propertyId,
  onChange,
  reload,
  showToast,
}: {
  organizationId: string;
  customers: any[];
  value: string;
  /** The chosen service address, when the customer has more than one. */
  propertyId?: string;
  onChange: (memberId: string, propertyId: string) => void;
  reload: () => Promise<any[]>;
  showToast: (s: string) => void;
}) {
  const [mode, setMode] = useState<"pick" | "new">("pick"),
    [search, setSearch] = useState(""),
    [busy, setBusy] = useState(false),
    [form, setForm] = useState({ first_name: "", last_name: "", email: "", phone: "", address: "", city: "", state: "", zip: "", square_feet: "", lead_source: "" });
  const { sources } = useLeadSources(organizationId);
  const chosen = customers.find((c) => c.id === value);
  const homes: any[] = chosen?.properties || [];
  const home = homes.find((p) => p.id === propertyId) || homes[0];
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers.slice(0, 8);
    return customers
      .filter((c) => `${c.first_name} ${c.last_name} ${c.email} ${c.phone || ""} ${c.properties?.[0]?.address_line1 || ""}`.toLowerCase().includes(q))
      .slice(0, 8);
  }, [customers, search]);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const create = async () => {
    const email = form.email.trim().toLowerCase();
    if (!form.first_name.trim() || !form.last_name.trim()) return showToast("Enter the customer's first and last name.");
    if (!/^\S+@\S+\.\S+$/.test(email)) return showToast("Enter the customer's email so they can get the estimate.");
    if (!form.address.trim() || !form.city.trim()) return showToast("Enter the service address.");
    const existing = findExistingPerson(customers, form);
    if (existing) {
      onChange(existing.id, existing.properties?.[0]?.id || "");
      setMode("pick");
      return showToast(`${personName(existing)} is already a ${kindLabel(existing).toLowerCase()}, so they were picked instead of adding them again.`);
    }
    setBusy(true);
    const { data, error } = await db.rpc("care_admin_create_member", {
      p_email: email,
      p_first_name: form.first_name.trim(),
      p_last_name: form.last_name.trim(),
      p_phone: form.phone.trim(),
      p_address: form.address.trim(),
      p_city: form.city.trim(),
      p_state: form.state.trim(),
      p_postal_code: form.zip.trim(),
    });
    if (error || !data) {
      setBusy(false);
      return showToast(`The customer could not be added: ${error?.message || "unknown error"}`);
    }
    // New customers from an estimate are one-time customers until they sign a
    // plan. Never relabel someone who was already on file.
    if (!customers.some((c) => c.id === String(data))) await markOneTimeCustomer(String(data));
    let rows = await reload();
    let row = rows.find((c: any) => c.id === String(data));
    const size = parseSquareFeet(form.square_feet);
    if (size && row?.properties?.[0]?.id) {
      await saveSquareFeet(row.properties[0].id, size);
      rows = await reload();
      row = rows.find((c: any) => c.id === String(data));
    }
    if (form.lead_source) await saveNewCustomerExtras(organizationId, String(data), { ...emptyNewExtras(), lead_source: form.lead_source });
    setBusy(false);
    onChange(String(data), row?.properties?.[0]?.id || "");
    setMode("pick");
    showToast("Customer added.");
  };
  if (chosen && mode === "pick")
    return (
      <div className="sales-customer-chosen">
        <span className="sales-avatar">{`${chosen.first_name?.[0] || ""}${chosen.last_name?.[0] || ""}`.toUpperCase()}</span>
        <span>
          <b>
            {personName(chosen)} <span className={`sales-kind ${isOneTime(chosen) ? "is-customer" : "is-member"}`}>{kindLabel(chosen)}</span>
          </b>
          <small>
            {[home?.address_line1, home?.city].filter(Boolean).join(", ") || "No address on file"} ·{" "}
            {home?.square_feet ? `${Number(home.square_feet).toLocaleString("en-US")} sq ft · ` : ""}
            {chosen.email}
          </small>
          {homes.length > 1 && (
            <label className="sales-home-pick">
              Service address
              <select value={home?.id || ""} onChange={(e) => onChange(chosen.id, e.target.value)}>
                {homes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {homeLabel(p)}: {[p.address_line1, p.city].filter(Boolean).join(", ")}
                  </option>
                ))}
              </select>
            </label>
          )}
        </span>
        <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => onChange("", "")}>
          Change
        </button>
      </div>
    );
  return (
    <div className="sales-customer">
      <div className="ds-seg" role="group" aria-label="Customer">
        <button type="button" aria-pressed={mode === "pick"} onClick={() => setMode("pick")}>
          Existing customer
        </button>
        <button type="button" aria-pressed={mode === "new"} onClick={() => setMode("new")}>
          New customer
        </button>
      </div>
      {mode === "pick" ? (
        <>
          <input className="ds-search" placeholder="Search name, email, phone or address" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="sales-customer-list">
            {matches.length ? (
              matches.map((c) => (
                <button type="button" key={c.id} onClick={() => onChange(c.id, c.properties?.[0]?.id || "")}>
                  <b>
                    {personName(c)} <span className={`sales-kind ${isOneTime(c) ? "is-customer" : "is-member"}`}>{kindLabel(c)}</span>
                  </b>
                  <small>{[c.properties?.[0]?.address_line1, c.email].filter(Boolean).join(" · ")}</small>
                </button>
              ))
            ) : (
              <p className="ds-note">No match. Add them as a new customer.</p>
            )}
          </div>
        </>
      ) : (
        <div className="ds-form-grid">
          <label className="ds-field">First name<input value={form.first_name} onChange={(e) => set("first_name", e.target.value)} /></label>
          <label className="ds-field">Last name<input value={form.last_name} onChange={(e) => set("last_name", e.target.value)} /></label>
          <label className="ds-field">Email<input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} /></label>
          <label className="ds-field">Mobile phone<input type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} /></label>
          <label className="ds-field wide">Service address<AddressInput value={form.address} onChange={(text) => set("address", text)} onPick={(a) => setForm((f) => ({ ...f, address: a.line1, city: a.city || f.city, state: a.state || f.state, zip: a.zip || f.zip }))} /></label>
          <label className="ds-field">City<input value={form.city} onChange={(e) => set("city", e.target.value)} /></label>
          <div className="sales-two">
            <label className="ds-field">State<input value={form.state} maxLength={2} onChange={(e) => set("state", e.target.value.toUpperCase())} /></label>
            <label className="ds-field">ZIP<input inputMode="numeric" value={form.zip} onChange={(e) => set("zip", e.target.value)} /></label>
          </div>
          <label className="ds-field">
            Home size (sq ft)
            <input inputMode="numeric" placeholder="e.g. 2,350" value={form.square_feet} onChange={(e) => set("square_feet", e.target.value)} />
            <small className="ds-note">Sets the service plan price.</small>
          </label>
          <label className="ds-field">
            Lead source
            <select value={form.lead_source} onChange={(e) => set("lead_source", e.target.value)}>
              <option value="">Not set</option>
              {sources.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <div className="wide">
            <button type="button" className="ds-btn ds-btn-primary" disabled={busy} onClick={create}>
              {busy ? "Adding…" : "Add customer"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Services on an option, job or invoice. One-time items can be marked
 * optional (the customer ticks them). Plan items have "times a year".
 */
export function ItemsEditor({
  items,
  onChange,
  catalog,
  mode = "one_time",
}: {
  items: EstimateItem[];
  onChange: (items: EstimateItem[]) => void;
  catalog: CatalogService[];
  mode?: "one_time" | "plan" | "invoice";
}) {
  const update = (id: string, changes: Partial<EstimateItem>) => onChange(items.map((i) => (i.id === id ? { ...i, ...changes } : i)));
  const remove = (id: string) => onChange(items.filter((i) => i.id !== id));
  // The customer's satellite measurements (estimate editor only).
  const measurements = useMeasurements();
  const add = (catalogId: string) => {
    const from = catalog.find((c) => c.id === catalogId);
    // Flat unless measured: a measurement that goes with this service prices it by size.
    const hit = from ? measurements.flatMap((m) => suggestionsFor(m, [], [from as any]))[0] : undefined;
    const p = from ? servicePricing(from) : null;
    onChange([...items, newItem(from, mode === "plan", hit && p?.rateUnit ? { [p.rateUnit]: hit.quantity } : {})]);
  };
  return (
    <div className="sales-items">
      {items.map((item) => {
        const unit = (item.unit || "flat") as Unit;
        const line = lineCents(item);
        // The price book service behind this line, if it has both a flat price and a rate.
        const svc = item.catalog_id ? catalog.find((c) => c.id === item.catalog_id) : undefined;
        const prices = svc ? servicePricing(svc) : null;
        const sizeUnit: "sqft" | "linear_ft" | null = unit === "sqft" || unit === "linear_ft" ? unit : prices?.rateCents ? prices.rateUnit : null;
        const byRate = Boolean(sizeUnit && unit === sizeUnit);
        const pickSize = (q: number) =>
          update(item.id, byRate ? { quantity: q } : { unit: sizeUnit as Unit, quantity: q, unit_price: prices!.rateCents / 100 });
        return (
          <div className="sales-item" key={item.id}>
            <div className="sales-item-main">
              <input
                aria-label="Service"
                className="sales-item-name"
                placeholder="Service"
                value={item.name}
                onChange={(e) => update(item.id, { name: e.target.value })}
              />
              <textarea
                aria-label="Description"
                rows={2}
                className="sales-item-desc"
                placeholder="Description the customer sees (optional)"
                value={item.description || ""}
                onChange={(e) => update(item.id, { description: e.target.value })}
              />
            </div>
            <div className="sales-item-nums">
              <label className="sales-mini">
                <span>Pricing</span>
                <select value={unit} onChange={(e) => update(item.id, { unit: e.target.value as Unit, quantity: e.target.value === "flat" ? 1 : item.quantity })}>
                  {Object.entries(UNITS).map(([k, u]) => (
                    <option key={k} value={k}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </label>
              {unit !== "flat" && (
                <label className="sales-mini sales-qty">
                  <span>{unit === "each" ? "How many" : UNITS[unit].short}</span>
                  <input type="number" min="0" step="any" inputMode="decimal" value={item.quantity ?? 1} onChange={(e) => update(item.id, { quantity: e.target.value })} />
                </label>
              )}
              <label className="sales-mini sales-price">
                <span>{unit === "flat" ? "Price" : `$ per ${UNITS[unit].short}`}</span>
                <input type="number" min="0" step="0.01" inputMode="decimal" value={item.unit_price ?? ""} onChange={(e) => update(item.id, { unit_price: e.target.value })} />
              </label>
              {mode === "plan" && (
                <label className="sales-mini sales-qty">
                  <span>Times a year</span>
                  <select value={String(item.times_per_year || 1)} onChange={(e) => update(item.id, { times_per_year: Number(e.target.value) })}>
                    {Array.from({ length: MAX_TIMES_PER_YEAR }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}×
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <span className="sales-line-total" title={Number(item.minimum || 0) * 100 > Math.round(Number(item.quantity ?? 1) * Number(item.unit_price || 0) * 100) ? "Minimum charge" : undefined}>
                {formatMoney(line)}
                {mode === "plan" && <small>per visit</small>}
              </span>
              <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn" aria-label={`Remove ${item.name || "service"}`} onClick={() => remove(item.id)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            {sizeUnit && (measurements.some((m) => quantityFor(sizeUnit, m)) || (byRate && prices?.flatCents)) ? (
              <div className="pm-use">
                {measurements.some((m) => quantityFor(sizeUnit, m)) && (
                  <span>{byRate ? "Use measurement:" : `Price by size (${formatMoney(prices!.rateCents)} / ${UNITS[sizeUnit].short}):`}</span>
                )}
                {measurements.map((m, i) => {
                  const q = quantityFor(sizeUnit, m);
                  if (!q) return null;
                  return (
                    <button
                      type="button"
                      key={m.id}
                      className={byRate && Number(item.quantity) === q ? "active" : ""}
                      onClick={() => pickSize(q)}
                      title={sizeUnit === "linear_ft" && m.kind === "area" ? `${m.label} edge` : m.label}
                    >
                      <span className="pm-dot" style={{ background: colorFor(i) }} />
                      {m.label} {sizeUnit === "linear_ft" && m.kind === "area" ? `edge ${q.toLocaleString("en-US")} ft` : measurementValue(m)}
                    </button>
                  );
                })}
                {byRate && prices?.flatCents ? (
                  <button
                    type="button"
                    onClick={() => update(item.id, { unit: prices.flatUnit, quantity: 1, unit_price: prices.flatCents / 100 })}
                    title="Go back to this service's flat price"
                  >
                    Use flat price {servicePriceText({ ...svc, measured_unit: null, measured_price_cents: null }, formatMoney)}
                  </button>
                ) : null}
              </div>
            ) : null}
            <div className="sales-item-flags">
              {Number(item.minimum || 0) > 0 && <span className="ds-note">Minimum {money(item.minimum)}</span>}
              {mode !== "plan" && (
                <label className="ds-check">
                  <input type="checkbox" checked={Boolean(item.taxable)} onChange={(e) => update(item.id, { taxable: e.target.checked })} />
                  Taxable
                </label>
              )}
              {mode === "one_time" && (
                <label className="ds-check">
                  <input type="checkbox" checked={Boolean(item.optional)} onChange={(e) => update(item.id, { optional: e.target.checked })} />
                  Optional add-on (customer can tick it)
                </label>
              )}
            </div>
          </div>
        );
      })}
      <div className="sales-add-row">
        <select
          aria-label="Add a service from your price book"
          value=""
          onChange={(e) => {
            if (e.target.value) add(e.target.value);
          }}
        >
          <option value="">+ Add from price book…</option>
          {catalog.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {servicePriceText(c) ? ` · ${servicePriceText(c)}` : ""}
            </option>
          ))}
        </select>
        <button type="button" className="ds-btn ds-btn-sm" onClick={() => onChange([...items, newItem(undefined, mode === "plan")])}>
          <Icon name="plus" size={14} />
          Custom line
        </button>
      </div>
    </div>
  );
}

/** Choose how to send an estimate or invoice, then show the result and link. */
export function SendDialog({
  title,
  customer,
  send,
  onClose,
}: {
  title: string;
  customer: any;
  send: (how: "email" | "text" | "both" | "link", requested: boolean) => Promise<{ url?: string; message?: string; error?: string; warning?: boolean }>;
  onClose: () => void;
}) {
  const [how, setHow] = useState<"email" | "text" | "both" | "link">(customer?.phone ? "both" : "email"),
    [busy, setBusy] = useState(false),
    [requested, setRequested] = useState(false),
    [result, setResult] = useState<{ url?: string; message?: string; error?: string; warning?: boolean } | null>(null);
  const go = async () => {
    setBusy(true);
    const r = await send(how, (how === "text" || how === "both") && requested);
    if (how === "link" && r.url) {
      try {
        await navigator.clipboard.writeText(r.url);
      } catch {
        // the link is shown below to copy by hand
      }
    }
    setResult(r);
    setBusy(false);
  };
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={() => !busy && onClose()} />
      <div className="ds-modal sales-send" role="dialog" aria-modal="true" aria-labelledby="sales-send-title">
        <div className="ds-modal-head">
          <h2 id="sales-send-title">{title}</h2>
          <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn" aria-label="Close" onClick={() => !busy && onClose()}>
            <Icon name="close" size={18} />
          </button>
        </div>
        {!result ? (
          <>
            <p className="ds-note">
              To {personName(customer)} · {customer?.email || "no email"} · {customer?.phone || "no phone"}
            </p>
            <div className="sales-send-options">
              {(
                [
                  ["both", "Email and text", ""],
                  ["email", "Email only", ""],
                  ["text", "Text only", ""],
                  ["link", "Copy a link", "Send it yourself from your phone."],
                ] as const
              ).map(([k, label, hint]) => (
                <label key={k} className={`sales-send-option ${how === k ? "is-on" : ""}`}>
                  <input type="radio" name="sales-how" checked={how === k} onChange={() => setHow(k)} />
                  <span>
                    <b>{label}</b>
                    {hint && <small>{hint}</small>}
                  </span>
                </label>
              ))}
            </div>
            {(how === "text" || how === "both") && (
              <label className="ds-check sales-requested">
                <input type="checkbox" checked={requested} onChange={(e) => setRequested(e.target.checked)} />
                <span>
                  The customer gave me this number and asked to get this by text
                  <small>
                    Lets you text a new customer this one message. Customers who already agreed to texts don&apos;t need it. It ends with &quot;Reply STOP to opt
                    out&quot; and never goes to anyone who replied STOP.
                  </small>
                </span>
              </label>
            )}
            <div className="ds-form-actions">
              <button className="ds-btn" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button className="ds-btn ds-btn-primary" onClick={go} disabled={busy}>
                {busy ? "Sending…" : how === "link" ? "Create link" : "Send"}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className={`sales-send-result ${result.error ? "is-bad" : result.warning ? "is-warn" : "is-ok"}`}>
              {result.error || result.message}
            </p>
            {result.url && (
              <label className="ds-field">
                Private link
                <input readOnly value={result.url} onFocus={(e) => e.currentTarget.select()} />
              </label>
            )}
            <div className="ds-form-actions">
              <button className="ds-btn ds-btn-primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
