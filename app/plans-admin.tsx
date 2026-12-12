"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Plans: the company's standard plan (four visits a year, priced by home size,
// set up right here) and any other plans it sells, like "House wash, twice a
// year". "New plan" can start from a copy of the standard plan or from blank.
import "./plans-admin.css";
import DrawerBack from "./drawer-back";
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { Card, Empty, PageHead, StatusPill } from "./theme/ui";
import {
  SEASONS,
  blankPlan,
  clampVisits,
  defaultSeasons,
  howOften,
  planCharges,
  planProblem,
  planRow,
  serviceVisits,
  type ServicePlan,
} from "./service-plans";
import { DEFAULT_SIZE_TIERS, cleanTiers, servicePricing } from "../supabase/functions/_shared/sales-math.mjs";
import { useCatalog, useSalesSettings } from "./sales-shared";
import ServiceLibrary from "./service-library";
import TemplateSettings from "./template-settings";

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n % 1 ? 2 : 0 }).format(n || 0);
const PERIOD: Record<string, string> = { monthly: "month", quarterly: "quarter", semiannual: "6 months", annual: "year" };

export function priceText(plan: ServicePlan): string {
  const per = PERIOD[plan.billing_frequency] || "month";
  if (plan.pricing === "discount") {
    const c = planCharges(plan);
    return c.recurring == null ? "Discount plan" : `${money(c.recurring)}/${per} · ${c.discountPercent}% off one-time`;
  }
  if (plan.pricing === "size") {
    const prices = cleanTiers(plan.size_tiers).map((t: any) => t.monthly).filter((n: any) => n != null) as number[];
    if (!prices.length) return "Price by home size";
    const lo = Math.min(...prices),
      hi = Math.max(...prices);
    return `${lo === hi ? money(lo) : `${money(lo)}–${money(hi)}`}/month by home size`;
  }
  return `${money(Number(plan.recurring_amount || 0))}/${per}`;
}

export default function PlansAdmin({
  organizationId,
  programName,
  showToast,
  navigate,
}: {
  organizationId: string;
  programName: string;
  showToast: (message: string) => void;
  navigate: (section: string) => void;
}) {
  const [plans, setPlans] = useState<ServicePlan[]>([]),
    [loading, setLoading] = useState(true),
    [needsSql, setNeedsSql] = useState(false),
    [template, setTemplate] = useState<any>(null),
    [counts, setCounts] = useState<Record<string, number>>({}),
    [sizeChart, setSizeChart] = useState<any[]>(DEFAULT_SIZE_TIERS),
    [editing, setEditing] = useState<ServicePlan | null>(null),
    [editingDefault, setEditingDefault] = useState(false),
    [newMenu, setNewMenu] = useState(false);
  const catalog = useCatalog(organizationId);
  const { settings: salesSettings } = useSalesSettings(organizationId);

  const load = async () => {
    const [p, t, ag, sales] = await Promise.all([
      db.from("service_plans").select("*").eq("organization_id", organizationId).order("active", { ascending: false }).order("sort_order").order("created_at"),
      db.from("organization_templates").select("*").eq("organization_id", organizationId).maybeSingle(),
      db.from("service_agreements").select("service_plan_id,status,members!inner(organization_id)").eq("members.organization_id", organizationId).eq("status", "accepted"),
      db.from("organization_sales_settings").select("plan_size_tiers").eq("organization_id", organizationId).maybeSingle(),
    ]);
    setNeedsSql(Boolean(p.error));
    setPlans((p.data || []) as ServicePlan[]);
    setTemplate(t.data || null);
    const c: Record<string, number> = {};
    for (const a of (ag.data || []) as any[]) {
      const key = a.service_plan_id || "default";
      c[key] = (c[key] || 0) + 1;
    }
    setCounts(c);
    if (Array.isArray(sales.data?.plan_size_tiers) && sales.data.plan_size_tiers.length) setSizeChart(sales.data.plan_size_tiers);
    setLoading(false);
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);

  const defaultServices = (() => {
    const vs = template?.visit_services || {};
    return [...new Set([1, 2, 3, 4].flatMap((q) => (Array.isArray(vs[String(q)]) ? vs[String(q)] : [])))] as string[];
  })();

  const blankSized = (): ServicePlan => ({ ...blankPlan(), pricing: "size", size_tiers: cleanTiers(sizeChart).map((t: any) => ({ min: t.min, max: t.max, monthly: t.monthly })) });
  /** A new plan set up exactly like the standard plan: a visit each season,
   *  the same services on the same visits, priced by home size, billed monthly. */
  const standardCopy = (): ServicePlan => {
    const vs = template?.visit_services || {};
    const services = defaultServices.map((name) => {
      const on = [1, 2, 3, 4].filter((q) => Array.isArray(vs[String(q)]) && vs[String(q)].includes(name));
      return { name, visits: on.length === 4 ? [] : on };
    });
    return {
      ...blankSized(),
      name: plans.some((p) => p.name.trim().toLowerCase() === programName.trim().toLowerCase()) ? `${programName} (copy)` : programName,
      description: "Four visits a year, one each season, priced by the size of the home.",
      visits_per_year: 4,
      timing: "seasons",
      seasons: [1, 2, 3, 4],
      services: services.length ? services : [{ name: "", visits: [] }],
      visit_names: Array.isArray(template?.visit_titles) ? template.visit_titles.slice(0, 4).map((t: any) => String(t || "")) : [],
      billing_frequency: "monthly",
    };
  };
  const startNew = (kind: "standard" | "blank") => {
    setNewMenu(false);
    setEditing(kind === "standard" ? standardCopy() : blankSized());
  };
  const sizePrices = cleanTiers(sizeChart).map((t: any) => t.monthly).filter((n: any) => n != null && n !== "") as number[];
  const defaultPrice = sizePrices.length
    ? `${money(Math.min(...sizePrices))}${Math.max(...sizePrices) !== Math.min(...sizePrices) ? `–${money(Math.max(...sizePrices))}` : ""}/month by home size`
    : "Price by home size";

  const save = async (plan: ServicePlan) => {
    const row = planRow(plan, organizationId);
    const { error } = plan.id
      ? await db.from("service_plans").update(row).eq("id", plan.id)
      : await db.from("service_plans").insert({ ...row, sort_order: plans.length });
    if (error) return error.message;
    setEditing(null);
    showToast(plan.id ? "Plan saved. New agreements use it right away; signed ones keep what the customer agreed to." : "Plan added. Pick it when you start a new plan for a customer.");
    void load();
    return null;
  };

  return (
    <section className="admin-page ds-page plans-admin">
      <PageHead
        title="Plans"
        subtitle="The service plans you sell. Pick one when you start a plan for a customer or add it to an estimate."
        actions={
          <div className="plan-new">
            <button className="ds-btn ds-btn-primary" type="button" disabled={needsSql} aria-expanded={newMenu} onClick={() => setNewMenu((o) => !o)}>
              <Icon name="plus" size={16} /> New plan
            </button>
            {newMenu && (
              <>
                <button className="plan-new-backdrop" type="button" aria-label="Close" onClick={() => setNewMenu(false)} />
                <div className="plan-new-menu" role="menu">
                  <button type="button" role="menuitem" onClick={() => startNew("standard")}>
                    <b>Copy the standard plan</b>
                    <small>Four visits a year, one each season, priced by home size and billed monthly. Change anything after.</small>
                  </button>
                  <button type="button" role="menuitem" onClick={() => startNew("blank")}>
                    <b>Start from scratch</b>
                    <small>Pick the visits, services, billing and price yourself.</small>
                  </button>
                </div>
              </>
            )}
          </div>
        }
      />
      {needsSql && (
        <div className="ds-callout" role="status">
          <Icon name="alert" size={18} />
          <span>
            Adding more plans needs a quick database update. Run the SQL file 20261222100000_service_plans.sql in Supabase,
            then reload. Your default plan below keeps working as it is.
          </span>
        </div>
      )}
      {loading ? (
        <Card>
          <Empty>Loading your plans…</Empty>
        </Card>
      ) : (
        <div className="plans-grid">
          <article className="ds-card plan-card">
            <div className="plan-card-top">
              <div>
                <h2>{programName}</h2>
                <small>Your standard plan · 4 visits a year, one each season · billed monthly</small>
              </div>
              <StatusPill label="Standard" tone="brand" />
            </div>
            <b className="plan-card-price">{defaultPrice}</b>
            <div className="ds-chips">
              {defaultServices.slice(0, 8).map((s) => (
                <span className="ds-chip" key={s}>{s}</span>
              ))}
              {defaultServices.length > 8 && <span className="ds-chip">+{defaultServices.length - 8} more</span>}
            </div>
            <div className="plan-card-foot">
              <span className="ds-note">{counts.default || 0} signed {counts.default === 1 ? "customer" : "customers"}</span>
              <button className="ds-btn ds-btn-sm" type="button" onClick={() => setEditingDefault(true)}>
                Edit
              </button>
            </div>
          </article>
          {plans.map((plan) => (
            <article className={`ds-card plan-card${plan.active ? "" : " is-off"}`} key={plan.id}>
              <div className="plan-card-top">
                <div>
                  <h2>{plan.name}</h2>
                  <small>{howOften(plan)}</small>
                </div>
                {!plan.active && <StatusPill label="Not offered" tone="idle" />}
              </div>
              {plan.description && <p className="plan-card-desc">{plan.description}</p>}
              <b className="plan-card-price">{priceText(plan)}</b>
              <div className="ds-chips">
                {plan.services.slice(0, 8).map((s) => (
                  <span className="ds-chip" key={s.name}>
                    {s.name}
                    {s.visits?.length ? ` · visit ${s.visits.join(" & ")}` : ""}
                  </span>
                ))}
              </div>
              <div className="plan-card-foot">
                <span className="ds-note">{counts[plan.id || ""] || 0} signed {counts[plan.id || ""] === 1 ? "customer" : "customers"}</span>
                <button className="ds-btn ds-btn-sm" type="button" onClick={() => setEditing(plan)}>
                  Edit
                </button>
              </div>
            </article>
          ))}
          {!plans.length && !needsSql && (
            <button className="ds-card plan-card plan-card-add" type="button" onClick={() => setNewMenu(true)}>
              <Icon name="plus" size={20} />
              <b>Add another plan</b>
              <small>Like a twice-a-year house wash or a yearly roof cleaning.</small>
            </button>
          )}
        </div>
      )}
      {editingDefault && (
        <StandardPlanEditor
          organizationId={organizationId}
          programName={programName}
          showToast={showToast}
          navigate={navigate}
          onClose={() => {
            setEditingDefault(false);
            void load();
          }}
        />
      )}
      {editing && (
        <PlanEditor
          initial={editing}
          sizeChart={sizeChart}
          catalog={catalog}
          prepayMonths={salesSettings.plan_prepay_months ?? 3}
          suggestions={defaultServices}
          onClose={() => setEditing(null)}
          onSave={save}
        />
      )}
    </section>
  );
}

function PlanEditor({
  initial,
  sizeChart,
  catalog,
  prepayMonths,
  suggestions,
  onClose,
  onSave,
}: {
  initial: ServicePlan;
  sizeChart: any[];
  catalog: any[];
  prepayMonths: number;
  suggestions: string[];
  onClose: () => void;
  onSave: (plan: ServicePlan) => Promise<string | null>;
}) {
  const [plan, setPlan] = useState<ServicePlan>(() => ({
    ...blankPlan(),
    ...initial,
    seasons: initial.seasons?.length ? initial.seasons : defaultSeasons(initial.visits_per_year),
    services: initial.services?.length ? initial.services.map((s) => ({ ...s, visits: s.visits || [] })) : [{ name: "", visits: [] }],
    visit_names: initial.visit_names || [],
    size_tiers: initial.size_tiers || [],
  }));
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState("");
  const n = clampVisits(plan.visits_per_year);
  const set = (changes: Partial<ServicePlan>) => {
    setProblem("");
    setPlan((p) => ({ ...p, ...changes }));
  };
  /** One-time price of a service from the price book, or blank. */
  const bookPrice = (name: string) => {
    const hit = catalog.find((c: any) => String(c.name || "").trim().toLowerCase() === name.trim().toLowerCase());
    const flat = hit ? servicePricing(hit).flatCents : 0;
    return flat > 0 ? flat / 100 : "";
  };
  const withBookPrices = (services: ServicePlan["services"]) =>
    services.map((x) => (x.price === undefined || x.price === null || x.price === "" ? { ...x, price: bookPrice(x.name) } : x));
  const charges = planCharges(plan, null, prepayMonths);
  const per = PERIOD[plan.billing_frequency] || "month";
  const setService = (i: number, changes: Partial<{ name: string; visits: number[]; price: number | string | null }>) =>
    set({ services: plan.services.map((s, j) => (j === i ? { ...s, ...changes } : s)) });
  const toggleVisit = (i: number, v: number) => {
    const current = serviceVisits(plan.services[i], n);
    const next = current.includes(v) ? current.filter((x) => x !== v) : [...current, v].sort((a, b) => a - b);
    // A service is on at least one visit (none ticked used to flip back to every visit).
    if (!next.length) return;
    setService(i, { visits: next.length === n ? [] : next });
  };
  const setVisits = (value: number) => {
    const v = clampVisits(value);
    set({
      visits_per_year: v,
      seasons: defaultSeasons(v),
      // Fewer visits: a service only on visits that are gone moves to the last
      // visit instead of quietly becoming "every visit".
      services: plan.services.map((s) => {
        const kept = s.visits.filter((x) => x <= v);
        return { ...s, visits: s.visits.length && !kept.length ? (v > 1 ? [v] : []) : kept.length === v ? [] : kept };
      }),
    });
  };
  const toggleSeason = (q: number) =>
    set({ seasons: plan.seasons.includes(q) ? plan.seasons.filter((x) => x !== q) : [...plan.seasons, q].sort() });
  const setTier = (i: number, key: string, value: string) =>
    set({ size_tiers: plan.size_tiers.map((t, j) => (j === i ? { ...t, [key]: value === "" ? null : value } : t)) as ServicePlan["size_tiers"] });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const issue = planProblem(plan);
    if (issue) return setProblem(issue);
    setBusy(true);
    const error = await onSave(plan);
    setBusy(false);
    if (error) setProblem(`The plan could not be saved: ${error}`);
  };
  const used = new Set(plan.services.map((s) => s.name.trim().toLowerCase()));
  const ideas = suggestions.filter((s) => !used.has(s.toLowerCase())).slice(0, 8);
  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close plan" onClick={() => !busy && onClose()} />
      <aside className="ds-drawer plan-editor" role="dialog" aria-modal="true" aria-labelledby="plan-editor-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" aria-label="Close plan" onClick={onClose} disabled={busy}>
          <DrawerBack close={() => !busy && onClose()} />
        </button>
        <form onSubmit={submit} className="ds-drawer-body plan-editor-body">
          <div className="ds-drawer-head">
            <h2 id="plan-editor-title">{plan.id ? "Edit plan" : "New plan"}</h2>
            <p>Set what&apos;s included, how often you come out, and the price.</p>
          </div>

          <div className="ds-form-grid">
            <label className="ds-field wide">
              Plan name
              <input required value={plan.name} placeholder="House wash, twice a year" onChange={(e) => set({ name: e.target.value })} />
            </label>
            <label className="ds-field wide">
              Short description <small>Optional. Shown to customers on the agreement.</small>
              <input value={plan.description || ""} placeholder="A full soft wash of the house every spring and fall." onChange={(e) => set({ description: e.target.value })} />
            </label>
          </div>

          <h3 className="ds-section-title">How often</h3>
          <div className="ds-form-grid">
            <label className="ds-field">
              Visits a year
              <select value={n} onChange={(e) => setVisits(Number(e.target.value))}>
                <option value={1}>Once a year</option>
                <option value={2}>Twice a year</option>
                <option value={3}>3 times a year</option>
                <option value={4}>4 times a year</option>
              </select>
            </label>
            <label className="ds-field">
              When
              <select value={plan.timing} onChange={(e) => set({ timing: e.target.value as ServicePlan["timing"] })}>
                <option value="spread">Spread evenly from the start date</option>
                <option value="seasons">Same months every year</option>
              </select>
            </label>
          </div>
          {plan.timing === "seasons" ? (
            <div className="plan-seasons" role="group" aria-label="Months of the year">
              {[1, 2, 3, 4].map((q) => (
                <label className="ds-check" key={q}>
                  <input type="checkbox" checked={plan.seasons.includes(q)} onChange={() => toggleSeason(q)} />
                  {SEASONS[q]}
                </label>
              ))}
              <small className="ds-help">Pick {n}. Every customer on this plan gets visits in these months.</small>
            </div>
          ) : (
            <small className="ds-help">
              {n === 1 ? "One visit a year, around the start date." : `First visit near the start date, then every ${12 / n} months.`}
            </small>
          )}
          {n > 1 && (
            <div className="plan-visit-names">
              {Array.from({ length: n }, (_, i) => (
                <label className="ds-field" key={i}>
                  Visit {i + 1} name <small>Optional</small>
                  <input
                    value={plan.visit_names[i] || ""}
                    placeholder={
                      plan.timing === "seasons"
                        ? ({ 1: "Winter visit", 2: "Spring wash", 3: "Summer visit", 4: "Fall wash" } as Record<number, string>)[[...plan.seasons].sort((a, b) => a - b)[i]] || `Visit ${i + 1}`
                        : `Visit ${i + 1}`
                    }
                    onChange={(e) => {
                      const names = [...plan.visit_names];
                      names[i] = e.target.value;
                      set({ visit_names: names });
                    }}
                  />
                </label>
              ))}
            </div>
          )}

          <h3 className="ds-section-title">Services</h3>
          <div className="plan-services">
            {plan.services.map((s, i) => (
              <div className="plan-service" key={i}>
                <input
                  aria-label={`Service ${i + 1}`}
                  value={s.name}
                  placeholder="House soft wash"
                  onChange={(e) => setService(i, { name: e.target.value })}
                  onBlur={() => plan.pricing === "discount" && (s.price === undefined || s.price === "" || s.price === null) && setService(i, { price: bookPrice(s.name) })}
                />
                {plan.pricing === "discount" && (
                  <label className="plan-service-price">
                    <span>$</span>
                    <input
                      aria-label={`One-time price for ${s.name || `service ${i + 1}`}`}
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step=".01"
                      placeholder="One-time"
                      value={s.price ?? ""}
                      onChange={(e) => setService(i, { price: e.target.value })}
                    />
                  </label>
                )}
                {n > 1 && (
                  <div className="plan-service-visits" role="group" aria-label={`Visits for ${s.name || `service ${i + 1}`}`}>
                    {Array.from({ length: n }, (_, k) => k + 1).map((v) => (
                      <label className="ds-check" key={v}>
                        <input type="checkbox" checked={serviceVisits(s, n).includes(v)} onChange={() => toggleVisit(i, v)} />
                        Visit {v}
                      </label>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn"
                  aria-label={`Remove ${s.name || "service"}`}
                  onClick={() => set({ services: plan.services.filter((_, j) => j !== i) })}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            ))}
            <div className="plan-service-add">
              <button type="button" className="ds-btn ds-btn-sm" onClick={() => set({ services: [...plan.services, { name: "", visits: [] }] })}>
                <Icon name="plus" size={14} /> Add service
              </button>
              {ideas.map((idea) => (
                <button
                  type="button"
                  className="ds-chip plan-idea"
                  key={idea}
                  onClick={() => set({ services: [...plan.services.filter((x) => x.name.trim()), { name: idea, visits: [], price: plan.pricing === "discount" ? bookPrice(idea) : undefined }] })}
                >
                  + {idea}
                </button>
              ))}
            </div>
          </div>

          <h3 className="ds-section-title">Price</h3>
          <div className="ds-form-grid">
            <label className="ds-field">
              Pricing
              <select
                value={plan.pricing}
                onChange={(e) => {
                  const pricing = e.target.value as ServicePlan["pricing"];
                  set({
                    pricing,
                    services: pricing === "discount" ? withBookPrices(plan.services) : plan.services,
                    size_tiers:
                      pricing === "size" && !plan.size_tiers.length
                        ? cleanTiers(sizeChart).map((t: any) => ({ min: t.min, max: t.max, monthly: t.monthly }))
                        : plan.size_tiers,
                  });
                }}
              >
                <option value="size">Monthly price by home size (like your main plan)</option>
                <option value="flat">Same price for every home</option>
                <option value="discount">Discount off one-time prices</option>
              </select>
            </label>
            <label className="ds-field">
              Billed
              <select value={plan.billing_frequency} onChange={(e) => set({ billing_frequency: e.target.value as ServicePlan["billing_frequency"] })}>
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="semiannual">Twice a year</option>
                <option value="annual">Yearly</option>
              </select>
            </label>
            {plan.pricing === "flat" && (
              <label className="ds-field">
                Price per {PERIOD[plan.billing_frequency]}
                <input type="number" inputMode="decimal" min="0" step=".01" value={plan.recurring_amount ?? ""} onChange={(e) => set({ recurring_amount: e.target.value })} />
              </label>
            )}
            {plan.pricing === "discount" && (
              <>
                <label className="ds-field">
                  Plan discount (%)
                  <input type="number" inputMode="decimal" min="0" max="90" step="1" value={plan.discount_percent ?? ""} onChange={(e) => set({ discount_percent: e.target.value })} />
                </label>
                <label className="ds-field">
                  First charge ($) <small>The first cleaning, charged when they sign</small>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step=".01"
                    placeholder={charges.setup ? charges.setup.toFixed(2) : ""}
                    value={plan.first_charge ?? ""}
                    onChange={(e) => set({ first_charge: e.target.value })}
                  />
                </label>
              </>
            )}
          </div>
          {plan.pricing === "discount" ? (
            charges.valueYear > 0 ? (
              <div className="plan-math">
                <div className="plan-math-row">
                  <span>Booked one time, a year</span>
                  <b>{money(charges.valueYear)}</b>
                </div>
                <div className="plan-math-row">
                  <span>On the plan ({charges.discountPercent}% off), a year</span>
                  <b>{money(charges.valueYear * (1 - charges.discountPercent / 100))}</b>
                </div>
                <div className="plan-math-row is-key">
                  <span>First payment when they sign (pays the first visit)</span>
                  <b>{money(charges.setup)}</b>
                </div>
                <div className="plan-math-row is-key">
                  <span>Then every {per}, starting next {per}</span>
                  <b>{money(charges.recurring || 0)}</b>
                </div>
                <p className="plan-math-note">By the next visit they&apos;ve paid for it in full. Other ways to bill it:</p>
                <div className="plan-math-freqs" role="group" aria-label="Billing options">
                  {(["monthly", "quarterly", "semiannual", "annual"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      className={`ds-chip ${plan.billing_frequency === f ? "is-on" : ""}`}
                      aria-pressed={plan.billing_frequency === f}
                      onClick={() => set({ billing_frequency: f })}
                    >
                      {money(planCharges({ ...plan, billing_frequency: f }, null, prepayMonths).recurring || 0)} / {PERIOD[f]}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <p className="ds-note plan-charges">Enter each service&apos;s one-time price above. The app takes your discount off and works out the payments.</p>
            )
          ) : (
            <p className="ds-note plan-charges">
              First payment, like your main plan:{" "}
              {plan.billing_frequency === "monthly"
                ? `${prepayMonths} months of the price when they sign`
                : `one ${per} of the price when they sign`}
              . It pays for the first visit, and regular billing starts the next {per}.
            </p>
          )}
          {plan.pricing === "size" && (
            <div className="plan-tiers">
              <small className="ds-help">
                Type your home sizes and a monthly price for each, like your main plan. Leave &quot;To&quot; blank for &quot;and up&quot;, and the price blank to quote that size yourself.
              </small>
              <div className="ds-table-wrap">
                <table className="ds-table plan-tier-table">
                  <thead>
                    <tr>
                      <th>From (sq ft)</th>
                      <th>To (sq ft)</th>
                      <th>Monthly</th>
                      <th>First payment</th>
                      <th>Per {per}</th>
                      <th aria-label="Remove" />
                    </tr>
                  </thead>
                  <tbody>
                    {plan.size_tiers.map((t, i) => {
                      const monthly = Number(t.monthly) || 0;
                      const c = monthly ? planCharges({ ...plan, size_tiers: [{ min: 0, max: null, monthly }] }, 1, prepayMonths) : null;
                      return (
                        <tr key={i}>
                          <td>
                            <input aria-label="From square feet" inputMode="numeric" value={t.min ?? ""} onChange={(e) => setTier(i, "min", e.target.value.replace(/[^\d]/g, ""))} />
                          </td>
                          <td>
                            <input aria-label="To square feet" inputMode="numeric" placeholder="and up" value={t.max ?? ""} onChange={(e) => setTier(i, "max", e.target.value.replace(/[^\d]/g, ""))} />
                          </td>
                          <td>
                            <input aria-label="Monthly price" inputMode="decimal" placeholder="Quote" value={t.monthly ?? ""} onChange={(e) => setTier(i, "monthly", e.target.value.replace(/[^\d.]/g, ""))} />
                          </td>
                          <td className="plan-tier-calc">{c ? money(c.setup) : "Quote"}</td>
                          <td className="plan-tier-calc">{c ? money(c.recurring || 0) : "–"}</td>
                          <td>
                            <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn" aria-label="Remove this size" onClick={() => set({ size_tiers: plan.size_tiers.filter((_, j) => j !== i) })}>
                              <Icon name="close" size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="plan-tier-actions">
                <button
                  type="button"
                  className="ds-btn ds-btn-sm"
                  onClick={() => {
                    const last = cleanTiers(plan.size_tiers).slice(-1)[0];
                    const from = last ? (last.max === null ? last.min + 500 : last.max + 1) : 0;
                    set({ size_tiers: [...plan.size_tiers, { min: from, max: null, monthly: null }] });
                  }}
                >
                  <Icon name="plus" size={14} /> Add size
                </button>
                <button
                  type="button"
                  className="ds-btn ds-btn-sm ds-btn-ghost"
                  onClick={() => set({ size_tiers: cleanTiers(sizeChart).map((t: any) => ({ min: t.min, max: t.max, monthly: t.monthly })) })}
                >
                  Copy sizes and prices from my main plan
                </button>
              </div>
            </div>
          )}

          <label className="ds-check">
            <input type="checkbox" checked={plan.active} onChange={(e) => set({ active: e.target.checked })} />
            Offer this plan (uncheck to stop offering it; customers already on it keep it)
          </label>

          {problem && <div className="ds-alert-bad">{problem}</div>}
          <div className="ds-form-actions">
            <button type="button" className="ds-btn ds-btn-ghost" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button className="ds-btn ds-btn-primary" disabled={busy}>
              {busy ? "Saving…" : plan.id ? "Save plan" : "Add plan"}
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}

/** The standard plan: its home-size prices, first payment and what it includes
 *  (saved in sales settings) plus its visits, benefits and agreement terms
 *  (the company template). Used to live in Settings as two pages. */
function StandardPlanEditor({
  organizationId,
  programName,
  showToast,
  navigate,
  onClose,
}: {
  organizationId: string;
  programName: string;
  showToast: (message: string) => void;
  navigate: (section: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close plan" onClick={onClose} />
      <aside className="ds-drawer plan-editor plan-standard-editor" role="dialog" aria-modal="true" aria-labelledby="plan-standard-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" aria-label="Close plan" onClick={onClose}>
          <DrawerBack close={onClose} />
        </button>
        <div className="ds-drawer-body plan-editor-body">
          <div className="ds-drawer-head">
            <h2 id="plan-standard-title">{programName}</h2>
            <p>
              Your standard plan: a visit each season, priced by the size of the home. The name is your service plan name in{" "}
              <button type="button" className="ds-link" onClick={() => { onClose(); navigate("Workspace"); }}>
                Company &amp; brand
              </button>
              . Each part below saves on its own.
            </p>
          </div>
          <h3 className="plan-standard-step">1. Prices by home size</h3>
          <ServiceLibrary organizationId={organizationId} showToast={showToast} onChange={() => {}} part="plan-prices" />
          <h3 className="plan-standard-step">2. Visits, benefits and agreement terms</h3>
          <TemplateSettings organizationId={organizationId} programName={programName} showToast={showToast} />
        </div>
      </aside>
    </div>
  );
}
