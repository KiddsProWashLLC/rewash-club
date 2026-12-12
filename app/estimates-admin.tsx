"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Estimates: build an estimate with as many options as you like (each a set
// of one-time services), plus a service plan option that shows the yearly
// savings vs booking those services one time. Send it by email/text; the
// customer approves one option from a private link.
import { companyToday } from "./company-time.mjs";
import { fetchAll } from "./fetch-all";
import { useEffect, useRef, useState } from "react";
import DrawerBack from "./drawer-back";
import { FollowupPanel } from "./followup-settings";
import { draftKey, readDraft, resumeFrom, useFormDraft } from "./form-draft";
import { supabase as db } from "./supabase";
import { openRecord, useOpenTarget } from "./admin-links";
import { Icon } from "./theme/icons";
import { AllCheck, ArchivedToggle, ExportButton, RowCheck, SavedViews, SortSelect, SortTh, downloadCsv, isArchived, sortRows, useSelection, type CsvColumn, type SortState } from "./list-tools";
import { ArchiveRecordButton, RecordBulkBar } from "./people-tools";
import { rememberRecent } from "./recent-records";
import { HouseMeasureCard, MeasurementsContext } from "./property-measure";
import type { Measurement } from "./measure-math";
import { Empty, PageHead, Stat, StatusPill } from "./theme/ui";
import { CARE_TERMS, DEFAULT_BENEFITS } from "./agreement-content";
import { howOften, planCharges, planPrice, planSnapshot, serviceVisits, clampVisits, type ServicePlan } from "./service-plans";
import {
  cleanDeposit,
  defaultDeposit,
  depositCents,
  depositLabel,
  estimateProblem,
  estimateShownStatus,
  FREQUENCIES,
  formatMoney,
  oneTimeTotals,
  planTotals,
  tierFor,
  DEFAULT_PLAN_SERVICES,
  tierLabel,
  type EstimateOption,
} from "../supabase/functions/_shared/sales-math.mjs";
import {
  addDays,
  CustomerPicker,
  newItem,
  parseSquareFeet,
  saveSquareFeet,
  ItemsEditor,
  missingTable,
  money,
  NEEDS_SQL,
  personName,
  salesCall,
  PreviewDialog,
  saveSalesRow,
  SendDialog,
  shortDate,
  useOrgBrand,
  todayKey,
  uid,
  useCatalog,
  useCustomers,
  useSalesSettings,
} from "./sales-shared";

type Props = { organizationId: string; showToast: (s: string) => void; navigate: (s: string) => void; programName?: string };

const FILTERS = [
  ["all", "All"],
  ["draft", "Drafts"],
  ["open", "Waiting"],
  ["approved", "Approved"],
  ["declined", "Declined"],
  ["expired", "Expired"],
] as const;

/** What an estimate is worth for lists: the chosen option, else the lowest one-time option. */
import { estimateValue } from "./one-time-stats";
export { estimateValue };

export default function EstimatesAdmin({ organizationId, showToast, navigate, programName = "Service Plan" }: Props) {
  const [rows, setRows] = useState<any[]>([]),
    [loading, setLoading] = useState(true),
    [needsSql, setNeedsSql] = useState(false),
    [filter, setFilter] = useState<string>("all"),
    [search, setSearch] = useState(""),
    [showArchived, setShowArchived] = useState(false),
    [sort, setSort] = useState<SortState>(null),
    [editing, setEditing] = useState<any>(null),
    [editorKey, setEditorKey] = useState(0);
  // A link from another screen opens that exact estimate.
  useOpenTarget("Estimates", !loading, (target) => {
    if (target.create) return setEditing(target.memberId ? { member_id: target.memberId } : {});
    const row = target.recordId && rows.find((x: any) => x.id === target.recordId);
    if (row) setEditing(row);
  });
  const { customers, reload } = useCustomers(organizationId);
  const { settings, loaded: settingsLoaded } = useSalesSettings(organizationId);
  const catalog = useCatalog(organizationId);
  const load = async () => {
    const { data, error } = await fetchAll(() =>
      db
        .from("estimates")
        .select("*,members(id,first_name,last_name,email,phone),properties(address_line1,city)")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .order("id"),
    );
    if (missingTable(error)) setNeedsSql(true);
    else if (error) showToast(`Estimates could not be loaded: ${error.message}`);
    setRows(data || []);
    setLoading(false);
    return data || [];
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const open = sessionStorage.getItem("rewash:new-estimate-member");
    const blank = sessionStorage.getItem("rewash:new-estimate");
    if (open) {
      sessionStorage.removeItem("rewash:new-estimate-member");
      setEditing({ member_id: open });
    } else if (blank) {
      // The top bar's "New estimate" button.
      sessionStorage.removeItem("rewash:new-estimate");
      setEditing({});
    } else {
      // Bring back an estimate that was left unsaved (tab reloaded, phone
      // dropped the page, or you went to another screen and came back).
      const draft = readDraft(draftKey("estimate", organizationId));
      if (draft) {
        setEditing(resumeFrom(draft));
        showToast("Picked up the estimate you were working on.");
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);
  const today = todayKey();
  const archivedCount = rows.filter(isArchived).length;
  const shown = sortRows(
    rows.filter((e) => {
      if (isArchived(e) !== showArchived) return false;
      const s = estimateShownStatus(e, today);
      if (filter === "open" && !["sent", "viewed"].includes(s)) return false;
      if (!["all", "open"].includes(filter) && s !== filter) return false;
      const q = search.trim().toLowerCase();
      return !q || `${e.number} ${e.title} ${personName(e.members)} ${e.members?.email || ""} ${e.members?.phone || ""} ${e.properties?.address_line1 || ""}`.toLowerCase().includes(q);
    }),
    sort,
    {
      number: (e) => Number(e.number) || 0,
      customer: (e) => `${e.members?.last_name || ""} ${e.members?.first_name || ""}`.trim().toLowerCase() || null,
      options: (e) => (e.options || []).length,
      amount: (e) => (e.chosen_total != null ? Number(e.chosen_total) : estimateValue(e)),
      status: (e) => estimateShownStatus(e, today),
      date: (e) => e.sent_at || e.created_at,
    },
  );
  const sel = useSelection(shown.map((e) => e.id));
  const viewState = { search, filter, showArchived, sort };
  const applyView = (v: any) => {
    setSearch(String(v.search || ""));
    setFilter(String(v.filter || "all"));
    setShowArchived(Boolean(v.showArchived));
    setSort((v.sort as SortState) || null);
  };
  const csvColumns: CsvColumn<any>[] = [
    ["Number", (e) => e.number],
    ["Title", (e) => e.title],
    ["Customer", (e) => personName(e.members)],
    ["Email", (e) => e.members?.email],
    ["Phone", (e) => e.members?.phone],
    ["Address", (e) => e.properties?.address_line1],
    ["City", (e) => e.properties?.city],
    ["Status", (e) => estimateShownStatus(e, today)],
    ["Options", (e) => (e.options || []).length],
    ["Amount", (e) => (e.chosen_total != null ? Number(e.chosen_total) : estimateValue(e)).toFixed(2)],
    ["Chose", (e) => (e.chosen_kind === "plan" ? "Service plan" : e.chosen_kind === "one_time" ? "One-time" : "")],
    ["Created", (e) => String(e.created_at || "").slice(0, 10)],
    ["Sent", (e) => String(e.sent_at || "").slice(0, 10)],
    ["Approved", (e) => String(e.approved_at || "").slice(0, 10)],
  ];
  const monthStart = `${today.slice(0, 7)}-01`;
  const live = rows.filter((e) => !isArchived(e));
  const waiting = live.filter((e) => ["sent", "viewed"].includes(estimateShownStatus(e, today)));
  const decided = rows.filter((e) => ["approved", "declined"].includes(e.status) && String(e.approved_at || e.declined_at || "").slice(0, 10) >= addDays(today, -90));
  const won = decided.filter((e) => e.status === "approved");
  const approvedMonth = rows.filter((e) => e.status === "approved" && (e.approved_at ? companyToday(new Date(e.approved_at)) : "") >= monthStart);
  if (needsSql)
    return (
      <section className="ds-page">
        <PageHead title="Estimates" />
        <p className="sales-warn">{NEEDS_SQL}</p>
      </section>
    );
  return (
    <section className="ds-page sales-page">
      <PageHead
        title="Estimates"
        subtitle="Quote one-time cleanings with as many options as you like, and show what they'd save on a service plan."
        actions={
          <button className="ds-btn ds-btn-primary" onClick={() => setEditing({})}>
            <Icon name="plus" size={16} />
            New estimate
          </button>
        }
      />
      <div className="ds-stats">
        <Stat label="Waiting on customer" value={waiting.length} sub={`${money(waiting.reduce((s, e) => s + estimateValue(e), 0))} open`} onClick={() => setFilter("open")} />
        <Stat label="Approved this month" value={approvedMonth.length} sub={money(approvedMonth.reduce((s, e) => s + estimateValue(e), 0))} onClick={() => setFilter("approved")} />
        <Stat label="Close rate (90 days)" value={decided.length ? `${Math.round((won.length / decided.length) * 100)}%` : "—"} sub={`${won.length} of ${decided.length} decided`} />
        <Stat
          label="Chose a service plan"
          value={rows.filter((e) => e.chosen_kind === "plan").length}
          sub="Estimates that became plans"
          tone="brand"
        />
      </div>
      <section className="ds-card ds-card-flush">
        <div className="ds-toolbar">
          <input className="ds-search" aria-label="Search estimates" placeholder="Search number, customer, phone or address" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="ds-seg" role="group" aria-label="Filter estimates">
            {FILTERS.map(([k, label]) => (
              <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="ds-toolbar lt-toolbar-2">
          <SortSelect
            sort={sort}
            setSort={setSort}
            options={[
              ["amount", "amount (biggest first)", "desc"],
              ["customer", "customer A–Z", "asc"],
              ["date", "oldest first", "asc"],
            ]}
          />
          <span className="ds-card-meta">{shown.length} shown</span>
          <span className="lt-spacer" />
          <ArchivedToggle on={showArchived} set={setShowArchived} count={archivedCount} />
          <SavedViews list="estimates" organizationId={organizationId} current={viewState} onApply={applyView} />
          <ExportButton
            onClick={() => {
              downloadCsv("estimates", csvColumns, shown);
              showToast(`Exported ${shown.length} ${shown.length === 1 ? "estimate" : "estimates"}.`);
            }}
          />
        </div>
        <RecordBulkBar sel={sel} rows={shown} table="estimates" noun={["estimate", "estimates"]} csvName="estimates" csvColumns={csvColumns} showingArchived={showArchived} showToast={showToast} reload={load} />
        {loading ? (
          <Empty>Loading estimates…</Empty>
        ) : shown.length ? (
          <div className="ds-table-wrap">
            <table className="ds-table sales-table">
              <thead>
                <tr>
                  <SortTh k="number" sort={sort} setSort={setSort} firstDir="desc" lead={<AllCheck sel={sel} />}>
                    Estimate
                  </SortTh>
                  <SortTh k="customer" sort={sort} setSort={setSort}>
                    Customer
                  </SortTh>
                  <SortTh k="options" sort={sort} setSort={setSort} firstDir="desc">
                    Options
                  </SortTh>
                  <SortTh k="amount" sort={sort} setSort={setSort} className="ds-num" firstDir="desc">
                    Amount
                  </SortTh>
                  <SortTh k="date" sort={sort} setSort={setSort} firstDir="desc">
                    Status
                  </SortTh>
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => {
                  const s = estimateShownStatus(e, today);
                  const plan = (e.options || []).find((o: any) => o.kind === "plan");
                  return (
                    <tr key={e.id} className={`ds-clickable${sel.has(e.id) ? " is-picked" : ""}${isArchived(e) ? " is-archived" : ""}`} onClick={() => setEditing(e)}>
                      <td>
                        <RowCheck sel={sel} id={e.id} label={`estimate #${e.number}`} />
                        <b>#{e.number}</b>
                        {isArchived(e) && <span className="lt-archived-pill">Archived</span>}
                        <span className="ds-cell-sub">{e.title}</span>
                      </td>
                      <td>
                        {personName(e.members)}
                        <span className="ds-cell-sub">{e.properties?.address_line1 || e.members?.email}</span>
                      </td>
                      <td>
                        {(e.options || []).length} option{(e.options || []).length === 1 ? "" : "s"}
                        {plan && <span className="ds-cell-sub">Includes a service plan</span>}
                      </td>
                      <td className="ds-num">
                        {e.chosen_kind === "plan" ? `${money(e.chosen_total)}/${FREQUENCIES[(plan?.billing_frequency || "monthly") as "monthly"].label}` : money(estimateValue(e))}
                        {e.status !== "approved" && (e.options || []).filter((o: any) => o.kind !== "plan").length > 1 && <span className="ds-cell-sub">from</span>}
                      </td>
                      <td>
                        <StatusPill status={s} label={e.chosen_kind === "plan" ? "Chose plan" : undefined} tone={e.chosen_kind === "plan" ? "brand" : undefined} />
                        <span className="ds-cell-sub">{e.sent_at ? `Sent ${shortDate(e.sent_at)}` : `Created ${shortDate(e.created_at)}`}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>
            <b>{showArchived ? "No archived estimates." : rows.length ? "No estimates match." : "No estimates yet"}</b>
            <br />
            {rows.length ? "Try another filter." : "Create one for a one-time cleaning. Add options, and a service plan option to show their savings."}
          </Empty>
        )}
      </section>
      {editing && settingsLoaded && (
        <EstimateEditor
          key={editorKey}
          organizationId={organizationId}
          programName={programName}
          initial={editing}
          customers={customers}
          reloadCustomers={reload}
          catalog={catalog}
          settings={settings}
          showToast={showToast}
          navigate={navigate}
          onSaved={async (id: string) => {
            const next = await load();
            const fresh = next.find((x: any) => x.id === id);
            if (fresh) setEditing(fresh);
          }}
          reload={load}
          onDuplicate={(copy: any) => {
            setEditing(copy);
            setEditorKey((k) => k + 1);
          }}
          onClose={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </section>
  );
}

const blankOption = (n: number): EstimateOption => ({ id: uid(), kind: "one_time", name: `Option ${n}`, description: "", recommended: false, items: [], discount: "" });

function EstimateEditor({
  organizationId,
  programName,
  initial,
  customers,
  reloadCustomers,
  catalog,
  settings,
  showToast,
  navigate,
  onSaved,
  onDuplicate,
  onClose,
  reload,
}: any) {
  const locked = ["approved", "declined"].includes(initial.status);
  useEffect(() => {
    if (initial.id) rememberRecent({ kind: "estimate", id: initial.id, title: `Estimate #${initial.number ?? "—"} · ${initial.title || "Estimate"}`, sub: ["Estimate", personName(initial.members)].filter(Boolean).join(" · ") });
  }, [initial.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const restored = initial.__draft?.value;
  const [form, setForm] = useState<any>(() => restored?.form ?? ({
    id: initial.id || "",
    member_id: initial.member_id || "",
    property_id: initial.property_id || "",
    title: initial.title || "Estimate",
    valid_until: initial.valid_until || addDays(todayKey(), settings.estimate_valid_days || 30),
    message: initial.message ?? settings.estimate_message ?? "",
    // null on a saved estimate means "the company's default terms".
    terms: initial.terms ?? settings.estimate_terms ?? "",
    internal_notes: initial.internal_notes || "",
    tax_rate: initial.tax_rate ?? settings.tax_rate ?? 0,
    // A saved estimate keeps its own deposit; a new one starts from the company default.
    ...(initial.id || initial.deposit_type ? cleanDeposit(initial) : defaultDeposit(settings)),
    options: initial.options?.length ? initial.options : [blankOption(1)],
    status: initial.status || "draft",
  }));
  const [busy, setBusy] = useState(""),
    [sending, setSending] = useState(false),
    [previewing, setPreviewing] = useState<any>(null),
    [approveFor, setApproveFor] = useState<string>(""),
    [approveExtras, setApproveExtras] = useState<string[]>([]),
    [template, setTemplate] = useState<any>(null),
    [savedPlans, setSavedPlans] = useState<ServicePlan[]>([]),
    [homeSize, setHomeSize] = useState<string>(restored?.homeSize ?? "");
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const draft = useFormDraft(locked ? null : draftKey("estimate", organizationId), { form, homeSize }, initial);
  const keepRestoredSize = useRef(Boolean(restored));
  const customer = customers.find((c: any) => c.id === form.member_id);
  const brand = useOrgBrand(organizationId);
  const homeProperty = customer?.properties?.find((x: any) => x.id === form.property_id) || customer?.properties?.[0];
  const savedSize = homeProperty?.square_feet ? String(homeProperty.square_feet) : "";
  // Show the customer's saved home size when they are picked.
  useEffect(() => {
    if (keepRestoredSize.current) {
      keepRestoredSize.current = false;
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHomeSize(savedSize ? Number(savedSize).toLocaleString("en-US") : "");
  }, [form.member_id, savedSize]);
  const squareFeet = parseSquareFeet(homeSize);
  const tier = tierFor(squareFeet, settings.plan_size_tiers);
  useEffect(() => {
    db.from("organization_templates")
      .select("agreement_terms,included_benefits,visit_services")
      .eq("organization_id", organizationId)
      .maybeSingle()
      .then(({ data }) => setTemplate(data || {}));
  }, [organizationId]);
  // The company's other plans (Plans screen). Before that update is run the
  // table is missing and only the standard plan is offered.
  useEffect(() => {
    db.from("service_plans")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("active", true)
      .order("sort_order")
      .then(({ data }) => setSavedPlans((data as ServicePlan[]) || []));
  }, [organizationId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && !sending && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  /** Closing on purpose drops the draft; unsaved changes ask first. */
  const close = (fromBackdrop = false) => {
    if (busy) return;
    if (draft.dirty) {
      if (fromBackdrop) return;
      if (!window.confirm("Close this estimate? Changes you haven't saved will be lost.")) return;
    }
    draft.discard();
    onClose();
  };
  const set = (changes: any) => setForm((f: any) => ({ ...f, ...changes }));
  const setOption = (id: string, changes: Partial<EstimateOption>) =>
    set({ options: form.options.map((o: EstimateOption) => (o.id === id ? { ...o, ...changes } : changes.recommended ? { ...o, recommended: false } : o)) });
  const move = (index: number, by: number) => {
    const next = [...form.options];
    const [row] = next.splice(index, 1);
    next.splice(Math.max(0, Math.min(next.length, index + by)), 0, row);
    set({ options: next });
  };
  const oneTimeOptions = form.options.filter((o: EstimateOption) => o.kind !== "plan");
  /** What the plan includes: Settings first, then the agreement template, then the one-time options. */
  const includedServices = (): { name: string; times_per_year: number }[] => {
    if (settings.plan_services?.length) return settings.plan_services;
    const counts = new Map<string, { name: string; times_per_year: number }>();
    for (const q of ["1", "2", "3", "4"])
      for (const raw of template?.visit_services?.[q] || []) {
        const name = String(raw || "").trim();
        if (!name) continue;
        const key = name.toLowerCase();
        const row = counts.get(key) || { name, times_per_year: 0 };
        row.times_per_year = Math.min(4, row.times_per_year + 1);
        counts.set(key, row);
      }
    if (counts.size) return [...counts.values()];
    return DEFAULT_PLAN_SERVICES;
  };
  /** Plan services priced from the price book (to show the one-time value) or from this estimate's one-time options. */
  const planItems = (services = includedServices()) =>
    services.map((svc) => {
      const key = svc.name.trim().toLowerCase();
      const fromOptions = oneTimeOptions.flatMap((o: EstimateOption) => o.items || []).find((i: any) => i.name?.trim().toLowerCase() === key);
      if (fromOptions) return { ...fromOptions, id: uid(), optional: false, times_per_year: svc.times_per_year };
      const fromBook = catalog.find((c: any) => c.name?.trim().toLowerCase() === key);
      // A service priced per sq ft uses the home's size (flat price when the size isn't known).
      const item = fromBook
        ? newItem(fromBook, true, squareFeet ? { sqft: Number(squareFeet) } : {})
        : { ...newItem(undefined, true), name: svc.name, unit_price: 0 };
      return { ...item, times_per_year: svc.times_per_year };
    });
  /** The plan's price from the home-size tier. */
  const sizePricing = () => ({
    billing_frequency: "monthly" as const,
    price_override: tier?.monthly ?? "",
    prepay_months: settings.plan_prepay_months ?? 3,
    square_feet: squareFeet,
    value_year: tier?.value ?? "",
  });
  /** A saved plan's services, with how many times a year each is done. */
  const savedPlanServices = (plan: ServicePlan) => {
    const n = clampVisits(plan.visits_per_year);
    return (plan.services || [])
      .filter((s) => String(s.name || "").trim())
      .map((s) => ({ name: s.name.trim(), times_per_year: serviceVisits(s, n).length }));
  };
  /** Price, billing and services of a saved plan for this home. */
  const savedPlanFields = (plan: ServicePlan) => {
    const c = planCharges(plan, squareFeet, settings.plan_prepay_months ?? 3);
    const n = clampVisits(plan.visits_per_year);
    // Discount plans carry their own one-time prices, so the customer sees
    // what the services cost booked one time and what they save.
    const items =
      plan.pricing === "discount"
        ? (plan.services || [])
            .filter((x) => String(x.name || "").trim())
            .map((x) => ({ ...newItem(undefined, true), name: x.name.trim(), unit_price: Number(x.price) || 0, times_per_year: serviceVisits(x, n).length }))
        : planItems(savedPlanServices(plan));
    return {
      items,
      billing_frequency: plan.billing_frequency || "monthly",
      price_override: c.recurring ?? "",
      plan_discount_percent: plan.pricing === "discount" ? c.discountPercent : settings.plan_discount_percent,
      // CARE-style monthly: months up front. Otherwise one charge when they sign.
      prepay_months: c.prepayMonths,
      setup_amount: c.prepayMonths ? "" : c.setup || "",
      square_feet: squareFeet,
      value_year: "",
      service_plan: planSnapshot(plan as any),
    };
  };
  const addSavedPlan = (plan: ServicePlan) => {
    const fields = savedPlanFields(plan);
    set({
      options: [
        ...form.options.map((o: EstimateOption) => ({ ...o, recommended: false })),
        {
          id: uid(),
          kind: "plan",
          name: plan.name,
          description: plan.description || howOften(plan),
          recommended: true,
          ...fields,
        },
      ],
    });
    if (fields.price_override === "")
      showToast(plan.pricing === "size" ? (squareFeet ? "This plan has no price for a home this size. Enter the plan price." : "Add the home size to price this plan.") : "Enter the plan price.");
  };
  const addPlan = () => {
    const sized = Boolean(tier?.monthly);
    set({
      options: [
        ...form.options.map((o: EstimateOption) => ({ ...o, recommended: false })),
        {
          id: uid(),
          kind: "plan",
          name: `${programName}`,
          description: "Everything below, done for you on a schedule all year.",
          recommended: true,
          items: planItems(),
          plan_discount_percent: settings.plan_discount_percent,
          setup_amount: "",
          ...(sized
            ? sizePricing()
            : {
                billing_frequency: settings.plan_billing_frequency || "monthly",
                price_override: "",
                square_feet: squareFeet,
                prepay_months: settings.plan_prepay_months ?? 3,
                value_year: tier?.value ?? "",
              }),
        },
      ],
    });
    if (!squareFeet) showToast("Add the home size to price the plan from your size chart.");
    else if (tier && !tier.monthly) showToast(`${tierLabel(tier)} needs a quote. Enter the plan price.`);
    else if (!tier) showToast("No size price covers this home. Enter the plan price, or add a tier in Settings > Price book.");
  };
  const planDefaults = () => {
    const labels = [0, 1, 2, 3].map((i) => template?.visit_services?._labels?.[i]?.trim() || `Q${i + 1}`);
    return {
      title: `${programName} Plan`,
      terms: template?.agreement_terms || CARE_TERMS.map((x, i) => `${i + 1}. ${x[0]} — ${x[1]}`).join("\n\n"),
      included_benefits: template?.included_benefits || DEFAULT_BENEFITS,
      terms_version: "2026.1",
      visit_labels: labels,
    };
  };
  const save = async (quiet = false): Promise<string> => {
    if (!form.member_id) {
      showToast("Choose a customer first.");
      return "";
    }
    setBusy("save");
    const propertyId = form.property_id || customer?.properties?.[0]?.id || "";
    if (propertyId && String(squareFeet || "") !== String(savedSize || "")) {
      const sizeError = await saveSquareFeet(propertyId, squareFeet);
      if (sizeError) showToast(`The home size wasn't saved: ${sizeError}`);
      else await reloadCustomers();
    }
    const row = {
      organization_id: organizationId,
      member_id: form.member_id,
      property_id: form.property_id || customer?.properties?.[0]?.id || null,
      title: String(form.title || "").trim() || "Estimate",
      valid_until: form.valid_until || null,
      message: String(form.message || "").trim() || null,
      internal_notes: String(form.internal_notes || "").trim() || null,
      tax_rate: Number(form.tax_rate) || 0,
      options: form.options,
      plan_defaults: form.options.some((o: EstimateOption) => o.kind === "plan") ? planDefaults() : null,
      terms: String(form.terms ?? "").trim(),
      ...cleanDeposit(form),
    };
    const { data, error, missing } = await saveSalesRow("estimates", form.id, row, ["terms", "deposit_type", "deposit_value"]);
    if (missing.includes("deposit_type") && cleanDeposit(form).deposit_type !== "none")
      showToast("Saved, but the deposit needs the database update (supabase/migrations/20270106100000_estimate_deposits.sql).");
    else if (missing.includes("terms")) showToast("Saved, but terms need the database update (supabase/migrations/20261229100000_estimate_invoice_terms.sql).");
    setBusy("");
    if (error || !data) {
      showToast(`The estimate could not be saved: ${error?.message || "unknown error"}`);
      return "";
    }
    set({ id: data.id });
    draft.markSaved({ form: { ...form, id: data.id }, homeSize });
    if (!quiet) showToast("Estimate saved.");
    await onSaved(data.id);
    return data.id;
  };
  const problem = estimateProblem(form);
  const startSend = async () => {
    if (problem) return showToast(problem);
    const id = await save(true);
    if (id) {
      setPreviewing(null);
      setSending(true);
    }
  };
  // Send always shows the customer's page first; Send on the preview sends it.
  const reviewThenSend = () => {
    if (problem) return showToast(problem);
    if (!form.member_id) return void startSend();
    setPreviewing(previewData());
  };
  /** What the customer's page will show, built from this draft (nothing is saved or sent). */
  const previewData = () => ({
    organization: brand || { name: "" },
    customer: { first_name: customer?.first_name || "Customer", last_name: customer?.last_name || "", phone_last4: null, sms_status: "opted_in" },
    property: homeProperty ? { address_line1: homeProperty.address_line1, city: homeProperty.city, state: homeProperty.state } : null,
    estimate: {
      number: initial.number || "",
      title: String(form.title || "").trim() || "Estimate",
      status: "sent",
      options: form.options,
      tax_rate: Number(form.tax_rate) || 0,
      message: String(form.message || "").trim() || null,
      terms: String(form.terms ?? "").trim() || null,
      valid_until: form.valid_until || null,
      chosen_option_id: null,
      chosen_optional: [],
      chosen_kind: null,
      has_plan_agreement: false,
      ...cleanDeposit(form),
    },
    card_fee_percent: 0,
    deposit: null,
  });
  const remove = async () => {
    if (!form.id || !window.confirm(`Delete estimate #${initial.number || ""}? This can't be undone.`)) return;
    const { error } = await db.from("estimates").delete().eq("id", form.id);
    if (error) return showToast(`It could not be deleted: ${error.message}`);
    showToast("Estimate deleted.");
    draft.discard();
    onClose();
  };
  const approve = async () => {
    const option = form.options.find((o: EstimateOption) => o.id === approveFor);
    if (!option) return;
    if (!window.confirm(`Approve "${option.name}" for ${personName(customer)}? ${option.kind === "plan" ? "A service plan agreement will be created for them to sign." : "A one-time job will be created to schedule."}`)) return;
    const id = await save(true);
    if (!id) return;
    setBusy("approve");
    // Add-ons the customer said yes to (ticked below).
    const extras = option.kind === "plan" ? [] : approveExtras.filter((x) => (option.items || []).some((i: any) => i.optional && i.id === x));
    const { data, error } = await salesCall({ action: "approve_estimate", estimate_id: id, option_id: option.id, optional_ids: extras, origin: window.location.origin });
    setBusy("");
    if (error) return showToast(error);
    showToast(data.message);
    setApproveFor("");
    setApproveExtras([]);
    await onSaved(id);
  };
  const duplicate = () =>
    onDuplicate({
      member_id: form.member_id,
      property_id: form.property_id,
      title: form.title,
      message: form.message,
      terms: form.terms,
      internal_notes: form.internal_notes,
      tax_rate: form.tax_rate,
      deposit_type: form.deposit_type,
      deposit_value: form.deposit_value,
      options: form.options.map((o: EstimateOption) => ({ ...o, id: uid(), items: o.items.map((i) => ({ ...i, id: uid() })) })),
    });
  const shown = estimateShownStatus({ ...initial, status: form.status }, todayKey());
  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close estimate" onClick={() => close(true)} />
      <aside className="ds-drawer sales-drawer" role="dialog" aria-modal="true" aria-labelledby="estimate-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" aria-label="Close estimate" onClick={() => close()}>
          <DrawerBack close={() => close()} />
        </button>
        <div className="ds-drawer-body">
          <div className="ds-drawer-head">
            <StatusPill status={shown} />
            <h2 id="estimate-title">{initial.number ? `Estimate #${initial.number}` : "New estimate"}</h2>
            <p>
              {locked
                ? initial.status === "approved"
                  ? `Approved ${shortDate(initial.approved_at)}${initial.signer_name ? ` by ${initial.signer_name}` : ""}.`
                  : `Declined ${shortDate(initial.declined_at)}${initial.decline_reason ? `: "${initial.decline_reason}"` : "."}`
                : "Add options for the customer to choose from. They approve one from their private link."}
            </p>
          </div>

          {initial.id && <FollowupPanel kind="estimate" record={initial} organizationId={organizationId} showToast={showToast} />}

          {locked ? (
            <LockedSummary estimate={initial} navigate={navigate} onDuplicate={duplicate} />
          ) : (
            <>
              <h3 className="sales-section">Customer</h3>
              <CustomerPicker
                organizationId={organizationId}
                customers={customers}
                value={form.member_id}
                propertyId={form.property_id}
                reload={reloadCustomers}
                showToast={showToast}
                onChange={(member_id: string, property_id: string) => set({ member_id, property_id })}
              />
              {homeProperty?.id && (
                <div className="sales-house">
                  <HouseMeasureCard
                    compact
                    organizationId={organizationId}
                    propertyId={homeProperty.id}
                    showToast={showToast}
                    onMeasurements={setMeasurements}
                    onAddSuggestion={(sg, m) => {
                      const svc = catalog.find((c: any) => c.id === sg.service.id) || sg.service;
                      const rateUnit = m.kind === "area" ? "sqft" : "linear_ft";
                      const item = newItem(svc, false, { [rateUnit]: sg.quantity });
                      let options = [...form.options];
                      let at = options.findIndex((o: EstimateOption) => o.kind !== "plan");
                      if (at < 0) {
                        options = [...options, blankOption(1)];
                        at = options.length - 1;
                      }
                      options[at] = { ...options[at], items: [...options[at].items, item] };
                      set({ options });
                      showToast(`Added ${svc.name} (${m.label}) to ${options[at].name}.`);
                    }}
                  />
                </div>
              )}
              <div className="ds-form-grid" style={{ marginTop: 14 }}>
                <label className="ds-field">
                  Title
                  <input value={form.title} onChange={(e) => set({ title: e.target.value })} />
                </label>
                <label className="ds-field">
                  Good until
                  <input type="date" value={form.valid_until || ""} onChange={(e) => set({ valid_until: e.target.value })} />
                </label>
                {form.member_id && (
                  <label className="ds-field">
                    Home size (sq ft)
                    <input inputMode="numeric" placeholder="e.g. 2,350" value={homeSize} onChange={(e) => setHomeSize(e.target.value)} />
                    <small className="ds-note">
                      {tier
                        ? tier.monthly
                          ? `${tierLabel(tier)}: plan is ${money(tier.monthly)}/month`
                          : `${tierLabel(tier)}: quote needed`
                        : squareFeet
                          ? "No size price covers this home."
                          : "Saved to their home. Sets the service plan price."}
                    </small>
                  </label>
                )}
                <label className="ds-field wide">
                  Note to the customer
                  <textarea rows={3} value={form.message || ""} onChange={(e) => set({ message: e.target.value })} placeholder="Shown at the top of their estimate" />
                </label>
                <label className="ds-field wide">
                  Terms
                  <textarea
                    rows={4}
                    value={form.terms ?? ""}
                    onChange={(e) => set({ terms: e.target.value })}
                    placeholder="Shown at the bottom of their estimate. Set the usual terms in Settings > Price book."
                  />
                </label>
              </div>

              <h3 className="sales-section">Options</h3>
              <p className="ds-note">The customer picks one. Add as many as you like. Mark one as recommended to highlight it.</p>
              <MeasurementsContext.Provider value={homeProperty?.id ? measurements : []}>
              <div className="sales-options">
                {form.options.map((o: EstimateOption, index: number) => (
                  <OptionEditor
                    key={o.id}
                    option={o}
                    index={index}
                    count={form.options.length}
                    taxRate={Number(form.tax_rate) || 0}
                    catalog={catalog}
                    settings={settings}
                    oneTimeOptions={oneTimeOptions}
                    tier={tier}
                    squareFeet={squareFeet}
                    savedPlan={o.service_plan ? savedPlans.find((x) => x.id === o.service_plan?.id) || null : undefined}
                    applySize={() => {
                      const saved = o.service_plan && savedPlans.find((x) => x.id === o.service_plan?.id);
                      setOption(o.id, saved ? savedPlanFields(saved) : { ...sizePricing(), items: planItems() });
                    }}
                    refreshServices={() => {
                      const saved = o.service_plan && savedPlans.find((x) => x.id === o.service_plan?.id);
                      setOption(o.id, saved ? { items: planItems(savedPlanServices(saved)), service_plan: planSnapshot(saved as any) } : { items: planItems() });
                    }}
                    change={(changes: Partial<EstimateOption>) => setOption(o.id, changes)}
                    move={(by: number) => move(index, by)}
                    remove={() => set({ options: form.options.filter((x: EstimateOption) => x.id !== o.id) })}
                    copy={() =>
                      set({
                        options: [
                          ...form.options.slice(0, index + 1),
                          { ...o, id: uid(), name: `${o.name} (copy)`, recommended: false, items: o.items.map((i) => ({ ...i, id: uid() })) },
                          ...form.options.slice(index + 1),
                        ],
                      })
                    }
                  />
                ))}
              </div>
              </MeasurementsContext.Provider>
              <div className="sales-add-options">
                <button className="ds-btn" onClick={() => set({ options: [...form.options, blankOption(oneTimeOptions.length + 1)] })}>
                  <Icon name="plus" size={16} />
                  One-time option
                </button>
                {savedPlans.length ? (
                  <select
                    className="ds-btn sales-plan-pick"
                    aria-label="Add a service plan option"
                    value=""
                    onChange={(e) => {
                      const id = e.target.value;
                      if (id === "standard") addPlan();
                      else {
                        const plan = savedPlans.find((x) => x.id === id);
                        if (plan) addSavedPlan(plan);
                      }
                    }}
                  >
                    <option value="" disabled>
                      + Service plan option…
                    </option>
                    <option value="standard">{programName} (standard plan)</option>
                    {savedPlans.map((plan) => (
                      <option key={plan.id} value={plan.id}>
                        {plan.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <button className="ds-btn" onClick={addPlan}>
                    <Icon name="sparkle" size={16} />
                    Service plan option
                  </button>
                )}
              </div>

              <div className="ds-form-grid" style={{ marginTop: 18 }}>
                <label className="ds-field">
                  Sales tax (%)
                  <input type="number" min="0" step="0.001" value={form.tax_rate} onChange={(e) => set({ tax_rate: e.target.value })} />
                  <small>On services marked taxable (one-time options only).</small>
                </label>
                <DepositField form={form} set={set} oneTimeOptions={oneTimeOptions} taxRate={Number(form.tax_rate) || 0} />
                <label className="ds-field">
                  Private note (team only)
                  <input value={form.internal_notes || ""} onChange={(e) => set({ internal_notes: e.target.value })} />
                </label>
              </div>

              {problem && form.member_id && <p className="ds-note sales-problem">Before sending: {problem}</p>}
              <div className="ds-form-actions sales-actions ds-sticky-actions">
                {form.id && (
                  <button className="ds-btn ds-btn-ghost ds-danger-text" onClick={remove} disabled={Boolean(busy)}>
                    Delete
                  </button>
                )}
                {initial.id && (
                  <ArchiveRecordButton
                    table="estimates"
                    row={initial}
                    label={`estimate #${initial.number ?? ""}`}
                    showToast={showToast}
                    reload={reload}
                    onArchived={() => {
                      draft.discard();
                      onClose();
                    }}
                  />
                )}
                {form.id && (
                  <button className="ds-btn ds-btn-ghost" onClick={duplicate} disabled={Boolean(busy)}>
                    Duplicate
                  </button>
                )}
                <span className="sales-spacer" />
                <button className="ds-btn" onClick={() => void save()} disabled={Boolean(busy)}>
                  {busy === "save" ? "Saving…" : "Save draft"}
                </button>
                <button className="ds-btn" onClick={() => setPreviewing(previewData())} disabled={Boolean(busy) || !form.member_id}>
                  <Icon name="photo" size={16} />
                  Preview
                </button>
                <button className="ds-btn ds-btn-primary" onClick={reviewThenSend} disabled={Boolean(busy)}>
                  <Icon name="inbox" size={16} />
                  {form.status === "draft" ? "Send" : "Resend"}
                </button>
              </div>
              {form.id && (
                <div className="sales-approve-for">
                  <span>Customer said yes in person or by phone?</span>
                  <select
                    aria-label="Option they chose"
                    value={approveFor}
                    onChange={(e) => {
                      setApproveFor(e.target.value);
                      setApproveExtras([]);
                    }}
                  >
                    <option value="">Pick the option…</option>
                    {form.options.map((o: EstimateOption) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  {(() => {
                    const picked = form.options.find((o: EstimateOption) => o.id === approveFor);
                    const addOns = picked && picked.kind !== "plan" ? (picked.items || []).filter((i: any) => i.optional) : [];
                    return addOns.length ? (
                      <div className="sales-approve-addons">
                        <small>Add-ons they want:</small>
                        {addOns.map((i: any) => (
                          <label key={i.id} className="ds-check">
                            <input
                              type="checkbox"
                              checked={approveExtras.includes(i.id)}
                              onChange={(e) => setApproveExtras((xs) => (e.target.checked ? [...xs, i.id] : xs.filter((x) => x !== i.id)))}
                            />
                            {i.name || "Add-on"}
                          </label>
                        ))}
                      </div>
                    ) : null;
                  })()}
                  <button className="ds-btn ds-btn-sm" disabled={!approveFor || Boolean(busy)} onClick={approve}>
                    {busy === "approve" ? "Approving…" : "Approve for them"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
      {previewing && <PreviewDialog kind="estimate" payload={previewing} onClose={() => setPreviewing(null)} onSend={locked ? undefined : startSend} />}
      {sending && (
        <SendDialog
          title={`Send estimate${initial.number ? ` #${initial.number}` : ""}`}
          customer={customer || initial.members}
          onClose={() => {
            setSending(false);
            void onSaved(form.id);
          }}
          send={async (how, requested) => {
            const { data, error } = await salesCall({
              action: "send_estimate",
              estimate_id: form.id,
              delivery: how,
              customer_requested_text: requested,
              origin: window.location.origin,
            });
            if (error) return { error };
            const status = form.status === "draft" ? "sent" : form.status;
            set({ status });
            draft.markSaved({ form: { ...form, status }, homeSize });
            return data;
          }}
        />
      )}
    </div>
  );
}

function OptionEditor({ option, index, count, taxRate, catalog, settings, change, move, remove, copy, tier, squareFeet, applySize, refreshServices, savedPlan }: any) {
  const plan = option.kind === "plan";
  const fromSaved = plan && Boolean(option.service_plan);
  const savedPrice = savedPlan ? planPrice(savedPlan, squareFeet) : null;
  const one = !plan ? oneTimeTotals(option, taxRate, option.items.filter((i: any) => i.optional).map((i: any) => i.id)) : null;
  const base = !plan ? oneTimeTotals(option, taxRate) : null;
  const p = plan ? planTotals(option, settings) : null;
  return (
    <div className={`sales-option ${plan ? "is-plan" : ""} ${option.recommended ? "is-recommended" : ""}`}>
      <div className="sales-option-head">
        <span className="sales-option-kind">{plan ? "Service plan" : `Option ${index + 1}`}</span>
        <label className="ds-check sales-rec">
          <input type="checkbox" checked={Boolean(option.recommended)} onChange={(e) => change({ recommended: e.target.checked })} />
          Recommended
        </label>
        <span className="sales-spacer" />
        <button className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn" aria-label="Move up" disabled={index === 0} onClick={() => move(-1)}>
          <Icon name="back" size={14} style={{ transform: "rotate(90deg)" }} />
        </button>
        <button className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn" aria-label="Move down" disabled={index === count - 1} onClick={() => move(1)}>
          <Icon name="back" size={14} style={{ transform: "rotate(-90deg)" }} />
        </button>
        <button className="ds-btn ds-btn-sm ds-btn-ghost" onClick={copy}>
          Copy
        </button>
        <button className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn" aria-label={`Remove ${option.name}`} onClick={remove}>
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="ds-form-grid">
        <label className="ds-field">
          Name
          <input value={option.name} onChange={(e) => change({ name: e.target.value })} placeholder={plan ? "e.g. Year-round care plan" : "e.g. House + driveway"} />
        </label>
        <label className="ds-field">
          Short description
          <input value={option.description || ""} onChange={(e) => change({ description: e.target.value })} />
        </label>
      </div>
      {fromSaved && (
        <div className="sales-size-note">
          <span>
            {savedPlan
              ? `${howOften(savedPlan)}. ${
                  savedPlan.pricing === "size"
                    ? squareFeet
                      ? savedPrice != null
                        ? `${Number(squareFeet).toLocaleString("en-US")} sq ft home: ${formatMoney(Math.round(savedPrice * 100))}/month from this plan's sizes.`
                        : "No size price in this plan covers this home. Set the plan price below."
                      : "Add the home size above to price this plan."
                    : "Price comes from the plan."
                }`
              : "This plan was turned off or deleted on the Plans screen. The estimate keeps what it had."}
          </span>
          {savedPlan && savedPrice != null && Number(option.price_override) !== savedPrice ? (
            <button type="button" className="ds-btn ds-btn-sm" onClick={applySize}>
              Use plan price
            </button>
          ) : null}
        </div>
      )}
      {plan && !fromSaved && (
        <div className="sales-size-note">
          <span>
            {squareFeet
              ? tier?.monthly
                ? `${Number(squareFeet).toLocaleString("en-US")} sq ft home (${tierLabel(tier)}): ${formatMoney(Math.round(tier.monthly * 100))}/month from your size chart.`
                : tier
                  ? `${Number(squareFeet).toLocaleString("en-US")} sq ft home: quote needed. Set the plan price below.`
                  : `${Number(squareFeet).toLocaleString("en-US")} sq ft home: no size price covers it. Set the plan price below.`
              : "Add the home size above to price this plan from your size chart."}
          </span>
          {squareFeet && tier?.monthly && (Number(option.price_override) !== tier.monthly || Number(option.square_feet) !== squareFeet || (tier.value && Number(option.value_year) !== tier.value)) ? (
            <button type="button" className="ds-btn ds-btn-sm" onClick={applySize}>
              Use size price and plan services
            </button>
          ) : null}
        </div>
      )}
      {plan ? (
        <div className="sales-plan-services">
          {fromSaved ? (
            <span>
              <b>
                Includes {option.service_plan.name} ({option.items.length} services).
              </b>{" "}
              The customer sees the services and how often. Change them on the Plans screen.
            </span>
          ) : (
            <span>
              <b>Includes your standard plan ({option.items.length} services).</b> The customer sees the services and how often. You set them once in Settings &gt;
              Price book &gt; What the plan includes.
            </span>
          )}
          {(!fromSaved || savedPlan) && (
            <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost" onClick={refreshServices}>
              {fromSaved ? "Refresh from plan" : "Refresh from Settings"}
            </button>
          )}
        </div>
      ) : (
        <ItemsEditor items={option.items} onChange={(items: any) => change({ items })} catalog={catalog} mode="one_time" />
      )}
      {plan ? (
        <>
          <div className="ds-form-grid ds-form-grid-3 sales-plan-fields">
            <label className="ds-field">
              Billed
              <select value={option.billing_frequency || "monthly"} onChange={(e) => change({ billing_frequency: e.target.value })}>
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="semiannual">Twice a year</option>
                <option value="annual">Once a year</option>
              </select>
            </label>
            <label className="ds-field">
              Plan price ($/{FREQUENCIES[(option.billing_frequency || "monthly") as "monthly"].label})
              <input type="number" min="0" step="0.01" value={option.price_override ?? ""} placeholder={(p!.periodCents / 100).toFixed(2)} onChange={(e) => change({ price_override: e.target.value })} />
            </label>
            {(option.billing_frequency || "monthly") === "monthly" && (
              <label className="ds-field">
                First payment (months of the price)
                <input type="number" min="0" max="12" value={option.prepay_months ?? ""} placeholder="0" onChange={(e) => change({ prepay_months: e.target.value })} />
              </label>
            )}
            <label className="ds-field">
              One-time value / year ($)
              <input type="number" min="0" step="1" value={option.value_year ?? ""} placeholder={p!.pricedYear ? (p!.pricedYear / 100).toFixed(0) : "Not set"} onChange={(e) => change({ value_year: e.target.value })} />
              <small>What a home this size typically pays a year to book all of it one time.</small>
            </label>
            {!(Number(option.prepay_months) > 0 && (option.billing_frequency || "monthly") === "monthly") && (
              <label className="ds-field">
                {fromSaved ? "First payment ($)" : "Sign-up fee ($)"}
                <input type="number" min="0" step="0.01" value={option.setup_amount ?? ""} placeholder="None" onChange={(e) => change({ setup_amount: e.target.value })} />
                {fromSaved && <small>Pays the first visit. Regular billing starts the next period.</small>}
              </label>
            )}
          </div>
          <dl className="ds-totals sales-plan-totals">
            <div>
              <dt>{p!.valueFromSize ? "Typical one-time value, all year" : "One-time, all year"}</dt>
              <dd>{formatMoney(p!.oneTimeYear)}</dd>
            </div>
            <div>
              <dt>Plan price</dt>
              <dd>
                {formatMoney(p!.periodCents)}/{FREQUENCIES[p!.frequency].label}
              </dd>
            </div>
            {p!.prepayMonths > 0 && (
              <div>
                <dt>First payment ({p!.prepayMonths}× monthly)</dt>
                <dd>{formatMoney(p!.firstPaymentCents)}</dd>
              </div>
            )}
            <div>
              <dt>Customer saves</dt>
              <dd className="sales-save">{formatMoney(p!.savingsYear)}/yr</dd>
            </div>
          </dl>
        </>
      ) : (
        <>
          <div className="ds-form-grid sales-plan-fields">
            <label className="ds-field">
              Discount ($)
              <input type="number" min="0" step="0.01" placeholder="None" value={option.discount ?? ""} onChange={(e) => change({ discount: e.target.value })} />
            </label>
          </div>
          <dl className="ds-totals">
            <div>
              <dt>Subtotal</dt>
              <dd>{formatMoney(base!.subtotal)}</dd>
            </div>
            {base!.discount > 0 && (
              <div>
                <dt>Discount</dt>
                <dd>−{formatMoney(base!.discount)}</dd>
              </div>
            )}
            {base!.tax > 0 && (
              <div>
                <dt>Tax</dt>
                <dd>{formatMoney(base!.tax)}</dd>
              </div>
            )}
            <div>
              <dt>Total</dt>
              <dd>{formatMoney(base!.total)}</dd>
            </div>
            {one!.total !== base!.total && (
              <div>
                <dt>With all add-ons</dt>
                <dd>{formatMoney(one!.total)}</dd>
              </div>
            )}
          </dl>
        </>
      )}
    </div>
  );
}

/** "Deposit to book" on one-time options: none, a percent, or a fixed amount. */
function DepositField({ form, set, oneTimeOptions, taxRate }: any) {
  const d = cleanDeposit(form);
  const type = form.deposit_type || "none";
  const example = oneTimeOptions.find((o: EstimateOption) => oneTimeTotals(o, taxRate).total > 0);
  const exampleTotal = example ? oneTimeTotals(example, taxRate).total : 0;
  return (
    <label className="ds-field">
      Deposit to book
      <span className="sales-deposit-row">
        <select
          value={type}
          onChange={(e) => set({ deposit_type: e.target.value, deposit_value: e.target.value === "none" ? 0 : form.deposit_value || (e.target.value === "percent" ? 25 : 100) })}
        >
          <option value="none">No deposit</option>
          <option value="percent">Percent of the job</option>
          <option value="fixed">Fixed amount</option>
        </select>
        {type !== "none" && (
          <input
            type="number"
            min="0"
            max={type === "percent" ? 100 : undefined}
            step={type === "percent" ? 1 : 0.01}
            aria-label={type === "percent" ? "Deposit percent" : "Deposit dollars"}
            value={form.deposit_value ?? ""}
            onChange={(e) => set({ deposit_value: e.target.value })}
          />
        )}
        {type !== "none" && <span className="sales-deposit-unit">{type === "percent" ? "%" : "$"}</span>}
      </span>
      <small>
        {d.deposit_type === "none"
          ? "Optional. Ask for a deposit by card when they approve a one-time option."
          : !oneTimeOptions.length
            ? "Only one-time options take a deposit. Plans never do."
            : example
              ? `${example.name || "Option"} (${formatMoney(exampleTotal)}): ${formatMoney(depositCents(d, exampleTotal))} due when they approve. It comes off the final invoice.`
              : `${depositLabel(d)} due when they approve. It comes off the final invoice.`}
      </small>
    </label>
  );
}

/** What's been paid toward the deposit on the job this estimate booked. */
function DepositStatus({ jobId }: { jobId: string }) {
  const [job, setJob] = useState<any>(null);
  useEffect(() => {
    // select("*") so a company without the deposits update just shows nothing.
    db.from("jobs").select("*").eq("id", jobId).maybeSingle().then(({ data }) => setJob(data));
  }, [jobId]);
  if (!job || !(Number(job.deposit_due) > 0)) return null;
  const owed = Math.max(0, Number(job.deposit_due) - Number(job.deposit_paid || 0));
  return (
    <>
      <dt>Deposit</dt>
      <dd>
        {money(job.deposit_due)} · {owed > 0 ? (Number(job.deposit_paid) > 0 ? `${money(owed)} still owed` : "not paid yet") : `paid ${shortDate(job.deposit_paid_at)}`}
      </dd>
    </>
  );
}

function LockedSummary({ estimate, navigate, onDuplicate }: any) {
  const chosen = (estimate.options || []).find((o: any) => o.id === estimate.chosen_option_id);
  return (
    <div className="sales-locked">
      <dl className="ds-kv">
        <dt>Customer</dt>
        <dd>{personName(estimate.members)}</dd>
        {chosen && (
          <>
            <dt>Chose</dt>
            <dd>
              {chosen.name} · {estimate.chosen_kind === "plan" ? `${money(estimate.chosen_total)} per ${FREQUENCIES[(chosen.billing_frequency || "monthly") as "monthly"].label}` : money(estimate.chosen_total)}
            </dd>
          </>
        )}
        {estimate.job_id && <DepositStatus jobId={estimate.job_id} />}
      </dl>
      <div className="sales-options">
        {(estimate.options || []).map((o: any) => (
          <div key={o.id} className={`sales-option is-readonly ${o.id === estimate.chosen_option_id ? "is-chosen" : ""}`}>
            <div className="sales-option-head">
              <b>{o.name}</b>
              {o.id === estimate.chosen_option_id && <StatusPill status="approved" label="Chosen" />}
            </div>
            <ul className="sales-readonly-items">
              {(o.items || []).map((i: any) => (
                <li key={i.id}>
                  {i.name}
                  {o.kind === "plan" ? ` · ${i.times_per_year || 1}× a year` : i.optional ? " · add-on" : ""}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="ds-form-actions">
        <button className="ds-btn" onClick={onDuplicate}>
          Duplicate as new estimate
        </button>
        {estimate.job_id && (
          <button className="ds-btn ds-btn-primary" onClick={() => openRecord(navigate, { section: "Jobs", recordId: estimate.job_id })}>
            Open job
          </button>
        )}
        {estimate.agreement_id && (
          <button className="ds-btn ds-btn-primary" onClick={() => openRecord(navigate, { section: "Agreements", agreementId: estimate.agreement_id, memberId: estimate.member_id })}>
            Open agreement
          </button>
        )}
      </div>
    </div>
  );
}

