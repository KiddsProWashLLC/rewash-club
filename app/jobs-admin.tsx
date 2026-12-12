"use client";
import { companyTimeZone, companyToday, zoneLabel } from "./company-time.mjs";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// One-time jobs: from approved estimates, or added by hand. Scheduled with
// the same Reschedule panel as visits; technicians see them on My day. When a
// job is marked done its invoice is drafted (or sent, if auto-send is on).
import { fetchAll } from "./fetch-all";
import { useEffect, useMemo, useState } from "react";
import DrawerBack from "./drawer-back";
import { draftKey, readDraft, resumeFrom, useFormDraft } from "./form-draft";
import { supabase as db } from "./supabase";
import { openRecord, useOpenTarget } from "./admin-links";
import { Icon } from "./theme/icons";
import { AllCheck, ArchivedToggle, ExportButton, FilterSelect, RowCheck, SavedViews, SortSelect, SortTh, distinct, downloadCsv, isArchived, sortRows, useSelection, type CsvColumn, type SortState } from "./list-tools";
import { ArchiveRecordButton, RecordBulkBar } from "./people-tools";
import { rememberRecent } from "./recent-records";
import { Empty, PageHead, Stat, StatusPill } from "./theme/ui";
import { formatCareDateTime } from "./local-date-time-input";
import { isMissed } from "./schedule-helpers";
import { openReschedule, useScheduleChanged } from "./reschedule";
import { TechnicianSelect } from "./technicians";
import { salesCall } from "./sales-shared";
import { depositOwedCents, formatMoney, invoiceTotals } from "../supabase/functions/_shared/sales-math.mjs";
import { RecordPaymentDialog } from "./invoices-admin";
import {
  CustomerPicker,
  ItemsEditor,
  missingTable,
  money,
  NEEDS_SQL,
  personName,
  shortDate,
  useCatalog,
  useCustomers,
  useSalesSettings,
} from "./sales-shared";

type Props = { organizationId: string; showToast: (s: string) => void; navigate: (s: string) => void };

const FILTERS = [
  ["open", "Open"],
  ["unscheduled", "Need a date"],
  ["scheduled", "Scheduled"],
  ["completed", "Done"],
  ["cancelled", "Cancelled"],
  ["all", "All"],
] as const;

export default function JobsAdmin({ organizationId, showToast, navigate }: Props) {
  const [rows, setRows] = useState<any[]>([]),
    [loading, setLoading] = useState(true),
    [needsSql, setNeedsSql] = useState(false),
    [filter, setFilter] = useState<string>("open"),
    [search, setSearch] = useState(""),
    [editing, setEditing] = useState<any>(null),
    [techFilter, setTechFilter] = useState(""),
    [showArchived, setShowArchived] = useState(false),
    [sort, setSort] = useState<SortState>(null);
  const { customers, reload } = useCustomers(organizationId);
  const { settings, loaded: settingsLoaded } = useSalesSettings(organizationId);
  const catalog = useCatalog(organizationId);
  // A link from another screen opens that exact job.
  useOpenTarget("Jobs", !loading, (target) => {
    if (target.create) return setEditing({ items: [], tax_rate: settings.tax_rate, member_id: target.memberId || undefined });
    const row = target.recordId && rows.find((x: any) => x.id === target.recordId);
    if (row) setEditing(row);
  });
  const load = async () => {
    const { data, error } = await fetchAll(() =>
      db
        .from("jobs")
        .select("*,members(id,first_name,last_name,email,phone),properties(address_line1,city),estimates!jobs_estimate_id_fkey(number),invoices(id,number,status,total)")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .order("id"),
    );
    if (missingTable(error)) setNeedsSql(true);
    else if (error) showToast(`Jobs could not be loaded: ${error.message}`);
    setRows(data || []);
    setLoading(false);
    return data || [];
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // "Schedule job" on a customer's page: a new job for that customer.
    const forMember = sessionStorage.getItem("rewash:new-job-member");
    // Bring back a job that was left unsaved.
    const draft = readDraft(draftKey("job", organizationId));
    if (forMember) {
      sessionStorage.removeItem("rewash:new-job-member");
      setEditing({ items: [], tax_rate: settings.tax_rate, member_id: forMember });
    } else if (draft) {
      setEditing(resumeFrom(draft));
      showToast("Picked up the job you were working on.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);
  useScheduleChanged(() => {
    void load().then((next) => editing?.id && setEditing(next.find((x: any) => x.id === editing.id) || null));
  });
  const archivedCount = rows.filter(isArchived).length;
  const shown = sortRows(
    rows
      .filter((j) => {
        if (isArchived(j) !== showArchived) return false;
        if (filter === "open" && ["completed", "cancelled"].includes(j.status)) return false;
        if (filter === "scheduled" && !["scheduled", "on_the_way", "in_progress"].includes(j.status)) return false;
        if (!["all", "open", "scheduled"].includes(filter) && j.status !== filter) return false;
        if (techFilter && String(j.technician_name || "").trim() !== techFilter) return false;
        const q = search.trim().toLowerCase();
        return !q || `${j.title} ${personName(j.members)} ${j.members?.phone || ""} ${j.properties?.address_line1 || ""} ${j.technician_name || ""}`.toLowerCase().includes(q);
      })
      .sort((a, b) => String(a.scheduled_start || "9999").localeCompare(String(b.scheduled_start || "9999"))),
    sort,
    {
      job: (j) => String(j.title || "").toLowerCase(),
      customer: (j) => `${j.members?.last_name || ""} ${j.members?.first_name || ""}`.trim().toLowerCase() || null,
      when: (j) => j.scheduled_start || null,
      total: (j) => Number(j.total || 0),
      status: (j) => j.status,
    },
  );
  const sel = useSelection(shown.map((j) => j.id));
  const techOptions = useMemo(() => distinct(rows.map((j) => j.technician_name)), [rows]);
  const viewState = { search, filter, techFilter, showArchived, sort };
  const applyView = (v: any) => {
    setSearch(String(v.search || ""));
    setFilter(String(v.filter || "open"));
    setTechFilter(String(v.techFilter || ""));
    setShowArchived(Boolean(v.showArchived));
    setSort((v.sort as SortState) || null);
  };
  const csvColumns: CsvColumn<any>[] = [
    ["Job", (j) => j.title],
    ["Customer", (j) => personName(j.members)],
    ["Email", (j) => j.members?.email],
    ["Phone", (j) => j.members?.phone],
    ["Address", (j) => j.properties?.address_line1],
    ["City", (j) => j.properties?.city],
    ["Date", (j) => (j.scheduled_start ? new Date(j.scheduled_start).toLocaleString("en-US") : "")],
    ["Technician", (j) => j.technician_name],
    ["Status", (j) => j.status],
    ["Total", (j) => Number(j.total || 0).toFixed(2)],
    ["Estimate #", (j) => j.estimates?.number],
    ["Invoice #", (j) => (j.invoices || []).find((i: any) => i.status !== "void")?.number],
    ["Done", (j) => String(j.completed_at || "").slice(0, 10)],
  ];
  const live = rows.filter((j) => !isArchived(j));
  const waiting = live.filter((j) => j.status === "unscheduled");
  const upcoming = live.filter((j) => ["scheduled", "on_the_way", "in_progress"].includes(j.status));
  const monthStart = new Date().toLocaleDateString("en-CA", { timeZone: companyTimeZone() }).slice(0, 7);
  const doneMonth = live.filter((j) => j.status === "completed" && (j.completed_at ? companyToday(new Date(j.completed_at)).slice(0, 7) : "") === monthStart);
  const toInvoice = live.filter((j) => j.status === "completed" && !(j.invoices || []).some((i: any) => i.status !== "void"));
  if (needsSql)
    return (
      <section className="ds-page">
        <PageHead title="One-time jobs" />
        <p className="sales-warn">{NEEDS_SQL}</p>
      </section>
    );
  return (
    <section className="ds-page sales-page">
      <PageHead
        title="One-time jobs"
        subtitle="Approved estimates land here. Schedule them like any visit; technicians see them on My day."
        actions={
          <>
            <button className="ds-btn" onClick={() => navigate("Estimates")}>
              Estimates
            </button>
            <button className="ds-btn ds-btn-primary" onClick={() => setEditing({ items: [], tax_rate: settings.tax_rate })}>
              <Icon name="plus" size={16} />
              New job
            </button>
          </>
        }
      />
      <div className="ds-stats">
        <Stat label="Need a date" value={waiting.length} sub={money(waiting.reduce((s, j) => s + Number(j.total || 0), 0))} tone={waiting.length ? "warn" : undefined} onClick={() => setFilter("unscheduled")} />
        <Stat label="Scheduled" value={upcoming.length} sub={money(upcoming.reduce((s, j) => s + Number(j.total || 0), 0))} onClick={() => setFilter("scheduled")} />
        <Stat label="Done this month" value={doneMonth.length} sub={money(doneMonth.reduce((s, j) => s + Number(j.total || 0), 0))} onClick={() => setFilter("completed")} />
        <Stat label="Done, no invoice" value={toInvoice.length} sub="Mark done drafts one" tone={toInvoice.length ? "warn" : undefined} onClick={() => setFilter("completed")} />
      </div>
      <section className="ds-card ds-card-flush">
        <div className="ds-toolbar">
          <input className="ds-search" aria-label="Search jobs" placeholder="Search job, customer, address or technician" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="ds-seg" role="group" aria-label="Filter jobs">
            {FILTERS.map(([k, label]) => (
              <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="ds-toolbar lt-toolbar-2">
          <FilterSelect label="Filter by technician" any="Any technician" value={techFilter} onChange={setTechFilter} options={techOptions} />
          <SortSelect
            sort={sort}
            setSort={setSort}
            defaultLabel="soonest first"
            options={[
              ["when", "latest first", "desc"],
              ["total", "total (biggest first)", "desc"],
              ["customer", "customer A–Z", "asc"],
            ]}
          />
          <span className="ds-card-meta">{shown.length} shown</span>
          <span className="lt-spacer" />
          <ArchivedToggle on={showArchived} set={setShowArchived} count={archivedCount} />
          <SavedViews list="jobs" organizationId={organizationId} current={viewState} onApply={applyView} />
          <ExportButton
            onClick={() => {
              downloadCsv("jobs", csvColumns, shown);
              showToast(`Exported ${shown.length} ${shown.length === 1 ? "job" : "jobs"}.`);
            }}
          />
        </div>
        <RecordBulkBar sel={sel} rows={shown} table="jobs" noun={["job", "jobs"]} csvName="jobs" csvColumns={csvColumns} showingArchived={showArchived} showToast={showToast} reload={load} />
        {loading ? (
          <Empty>Loading jobs…</Empty>
        ) : shown.length ? (
          <div className="ds-table-wrap">
            <table className="ds-table sales-table">
              <thead>
                <tr>
                  <SortTh k="job" sort={sort} setSort={setSort} lead={<AllCheck sel={sel} />}>
                    Job
                  </SortTh>
                  <SortTh k="customer" sort={sort} setSort={setSort}>
                    Customer
                  </SortTh>
                  <SortTh k="when" sort={sort} setSort={setSort}>
                    When
                  </SortTh>
                  <SortTh k="total" sort={sort} setSort={setSort} className="ds-num" firstDir="desc">
                    Total
                  </SortTh>
                  <SortTh k="status" sort={sort} setSort={setSort}>
                    Status
                  </SortTh>
                </tr>
              </thead>
              <tbody>
                {shown.map((j) => {
                  const invoice = (j.invoices || []).find((i: any) => i.status !== "void");
                  return (
                    <tr key={j.id} className={`ds-clickable${sel.has(j.id) ? " is-picked" : ""}${isArchived(j) ? " is-archived" : ""}`} onClick={() => setEditing(j)}>
                      <td>
                        <RowCheck sel={sel} id={j.id} label={j.title || "job"} />
                        <b>{j.title}</b>
                        {isArchived(j) && <span className="lt-archived-pill">Archived</span>}
                        <span className="ds-cell-sub">{j.estimates?.number ? `From estimate #${j.estimates.number}` : "Added by hand"}</span>
                      </td>
                      <td>
                        {personName(j.members)}
                        <span className="ds-cell-sub">{j.properties?.address_line1 || j.members?.email}</span>
                      </td>
                      <td>
                        {j.scheduled_start ? formatCareDateTime(j.scheduled_start, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "No date yet"}
                        <span className="ds-cell-sub">{j.technician_name || "No technician"}</span>
                      </td>
                      <td className="ds-num">
                        {money(j.total)}
                        {invoice ? (
                          <span className="ds-cell-sub">Invoice #{invoice.number}</span>
                        ) : depositOwedCents(j) > 0 ? (
                          <span className="ds-cell-sub">{formatMoney(depositOwedCents(j))} deposit due</span>
                        ) : Number(j.deposit_paid) > 0 ? (
                          <span className="ds-cell-sub">Deposit paid</span>
                        ) : null}
                      </td>
                      <td>{isMissed(j) ? <StatusPill status="missed" label="Missed" tone="bad" /> : <StatusPill status={j.status} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>
            <b>{showArchived ? "No archived jobs." : rows.length ? "No jobs match." : "No one-time jobs yet"}</b>
            <br />
            {rows.length ? "Try another filter." : "When a customer approves an estimate, the job shows up here waiting for a date."}
          </Empty>
        )}
      </section>
      {editing && settingsLoaded && (
        <JobEditor
          organizationId={organizationId}
          initial={editing}
          customers={customers}
          reloadCustomers={reload}
          catalog={catalog}
          showToast={showToast}
          navigate={navigate}
          onSaved={async (id: string) => {
            const next = await load();
            const fresh = next.find((x: any) => x.id === id);
            if (fresh) setEditing(fresh);
          }}
          onClose={() => setEditing(null)}
          reload={load}
        />
      )}
    </section>
  );
}

function JobEditor({ organizationId, initial, customers, reloadCustomers, catalog, showToast, navigate, onSaved, onClose, reload }: any) {
  useEffect(() => {
    if (initial.id) rememberRecent({ kind: "job", id: initial.id, title: initial.title || "One-time job", sub: ["Job", personName(initial.members)].filter(Boolean).join(" · ") });
  }, [initial.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const closed = ["completed", "cancelled"].includes(initial.status);
  const [form, setForm] = useState<any>(() => initial.__draft?.value ?? ({
    id: initial.id || "",
    member_id: initial.member_id || "",
    property_id: initial.property_id || "",
    title: initial.title || "One-time job",
    items: initial.items || [],
    discount: initial.discount || "",
    tax_rate: initial.tax_rate ?? 0,
    office_notes: initial.office_notes || "",
    technician_name: initial.technician_name || "",
  }));
  const draft = useFormDraft(["completed", "cancelled"].includes(initial.status) ? null : draftKey("job", organizationId), form, initial);
  const [busy, setBusy] = useState(""),
    [recordingDeposit, setRecordingDeposit] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  /** Closing on purpose drops the draft; unsaved changes ask first. */
  const close = (fromBackdrop = false) => {
    if (busy) return;
    if (draft.dirty) {
      if (fromBackdrop) return;
      if (!window.confirm("Close this job? Changes you haven't saved will be lost.")) return;
    }
    draft.discard();
    onClose();
  };
  const set = (changes: any) => setForm((f: any) => ({ ...f, ...changes }));
  const totals = invoiceTotals(form.items, Number(form.tax_rate) || 0, Number(form.discount) || 0);
  const customer = customers.find((c: any) => c.id === form.member_id);
  const invoice = (initial.invoices || []).find((i: any) => i.status !== "void");
  const save = async (extra: Record<string, unknown> = {}, quiet = false) => {
    if (!form.member_id) {
      showToast("Choose a customer first.");
      return "";
    }
    if (!form.items.some((i: any) => String(i.name || "").trim())) {
      showToast("Add at least one service.");
      return "";
    }
    setBusy("save");
    const row = {
      organization_id: organizationId,
      member_id: form.member_id,
      property_id: form.property_id || customer?.properties?.[0]?.id || null,
      title: String(form.title || "").trim() || "One-time job",
      items: form.items.filter((i: any) => String(i.name || "").trim()).map(({ optional: _o, ...i }: any) => i),
      discount: totals.discount / 100,
      tax_rate: Number(form.tax_rate) || 0,
      total: totals.total / 100,
      office_notes: String(form.office_notes || "").trim() || null,
      technician_name: String(form.technician_name || "").trim() || null,
      ...extra,
    };
    const { data, error } = form.id
      ? await db.from("jobs").update(row).eq("id", form.id).select("id").single()
      : await db.from("jobs").insert(row).select("id").single();
    setBusy("");
    if (error || !data) {
      showToast(`The job could not be saved: ${error?.message || "unknown error"}`);
      return "";
    }
    set({ id: data.id });
    draft.markSaved({ ...form, id: data.id });
    if (!quiet) showToast("Job saved.");
    await onSaved(data.id);
    return data.id as string;
  };
  const schedule = async () => {
    const id = await save({}, true);
    if (id) openReschedule({ kind: "job", id });
  };
  const markDone = async () => {
    if (!window.confirm(`Mark "${form.title}" done? ${invoice ? "" : "Its invoice will be drafted from these services."}`)) return;
    const id = await save({ status: "completed" }, true);
    if (!id) return;
    const { data } = await salesCall({ action: "job_status", job_id: id, status: "completed" });
    showToast(`Job marked done.${totals.total > 0 ? " Its invoice is in Invoices." : ""}${data?.message ? ` ${data.message}` : ""}`);
  };
  const onMyWay = async () => {
    const id = await save({ status: "on_the_way" }, true);
    if (!id) return;
    const { data, error } = await salesCall({ action: "job_status", job_id: id, status: "on_the_way" });
    showToast(error ? `Marked on the way, but the customer wasn't told: ${error}` : `On the way. ${data?.message || ""}`);
  };
  const cancel = async () => {
    if (!window.confirm(`Cancel "${form.title}"? It comes off the schedule.`)) return;
    const id = await save({ status: "cancelled" }, true);
    if (id) showToast("Job cancelled.");
  };
  const reopen = async () => {
    const { error } = await db.from("jobs").update({ status: initial.scheduled_start ? "scheduled" : "unscheduled" }).eq("id", initial.id);
    if (error) return showToast(`It could not be reopened: ${error.message}`);
    showToast("Job reopened.");
    await onSaved(initial.id);
  };
  const remove = async () => {
    if (!form.id || !window.confirm(`Delete "${form.title}"? This can't be undone.`)) return;
    const { error } = await db.from("jobs").delete().eq("id", form.id);
    if (error) return showToast(`It could not be deleted: ${error.message}`);
    showToast("Job deleted.");
    draft.discard();
    onClose();
  };
  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close job" onClick={() => close(true)} />
      <aside className="ds-drawer sales-drawer" role="dialog" aria-modal="true" aria-labelledby="job-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" aria-label="Close job" onClick={() => close()}>
          <DrawerBack close={() => close()} />
        </button>
        <div className="ds-drawer-body">
          <div className="ds-drawer-head">
            {initial.status && (isMissed(initial) ? <StatusPill status="missed" label="Missed" tone="bad" /> : <StatusPill status={initial.status} />)}
            <h2 id="job-title">{initial.id ? form.title : "New one-time job"}</h2>
            <p>
              {initial.scheduled_start
                ? `${formatCareDateTime(initial.scheduled_start, { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ${zoneLabel()}`
                : initial.id
                  ? "No date yet."
                  : "For work agreed without an estimate."}
              {initial.completed_at ? ` Done ${shortDate(initial.completed_at)}.` : ""}
            </p>
          </div>
          {initial.id && !closed && (
            <div className="rs-detail-actions">
              <button className="ds-btn ds-btn-primary" onClick={schedule} disabled={Boolean(busy)}>
                <Icon name="calendar" size={16} />
                {initial.scheduled_start ? "Reschedule" : "Schedule"}
              </button>
              {initial.scheduled_start && !["on_the_way", "in_progress"].includes(initial.status) && (
                <button className="ds-btn" onClick={onMyWay} disabled={Boolean(busy)}>
                  <Icon name="today" size={16} />
                  On my way
                </button>
              )}
              <button className="ds-btn" onClick={markDone} disabled={Boolean(busy)}>
                <Icon name="check" size={16} />
                Mark done
              </button>
            </div>
          )}
          {Number(initial.deposit_due) > 0 && initial.status !== "cancelled" && !(invoice && !(Number(initial.deposit_paid) > 0)) && (
            <div className="ds-callout sales-callout">
              <Icon name="money" size={16} />
              <div>
                <b>
                  Deposit {money(initial.deposit_due)} ·{" "}
                  {depositOwedCents(initial) > 0
                    ? Number(initial.deposit_paid) > 0
                      ? `${formatMoney(depositOwedCents(initial))} still owed`
                      : "not paid yet"
                    : `paid ${shortDate(initial.deposit_paid_at)}`}
                </b>
                <p>
                  {depositOwedCents(initial) > 0
                    ? "The customer can pay it by card from their estimate link. It comes off the invoice when the job is done."
                    : invoice
                      ? "Credited on the invoice."
                      : "It will come off the invoice when the job is done."}
                  {depositOwedCents(initial) > 0 && !invoice && (
                    <>
                      {" "}
                      <button className="ds-link" onClick={() => setRecordingDeposit(true)}>
                        Record cash or check
                      </button>
                    </>
                  )}
                </p>
              </div>
            </div>
          )}
          {invoice && (
            <div className="ds-callout sales-callout">
              <Icon name="agreement" size={16} />
              <div>
                <b>
                  Invoice #{invoice.number} · {money(invoice.total)}
                </b>
                <p>
                  <StatusPill status={invoice.status} />{" "}
                  <button className="ds-link" onClick={() => openRecord(navigate, { section: "Invoices", recordId: invoice.id })}>
                    Open invoice
                  </button>
                </p>
              </div>
            </div>
          )}
          <h3 className="sales-section">Customer</h3>
          {closed ? (
            <p>{personName(initial.members)}</p>
          ) : (
            <CustomerPicker
              organizationId={organizationId}
              customers={customers}
              value={form.member_id}
              propertyId={form.property_id}
              reload={reloadCustomers}
              showToast={showToast}
              onChange={(member_id: string, property_id: string) => set({ member_id, property_id })}
            />
          )}
          <div className="ds-form-grid" style={{ marginTop: 14 }}>
            <label className="ds-field">
              Job name
              <input value={form.title} disabled={closed} onChange={(e) => set({ title: e.target.value })} />
            </label>
            <label className="ds-field">
              Technician
              <TechnicianSelect organizationId={organizationId} value={form.technician_name} onChange={(name) => set({ technician_name: name })} />
            </label>
            <label className="ds-field wide">
              Notes for the technician
              <textarea rows={2} disabled={closed} value={form.office_notes} onChange={(e) => set({ office_notes: e.target.value })} placeholder="Gate code, where to park, what the customer asked for" />
            </label>
          </div>
          <h3 className="sales-section">Services</h3>
          {closed ? (
            <ul className="sales-readonly-items">
              {form.items.map((i: any) => (
                <li key={i.id || i.name}>{i.name}</li>
              ))}
            </ul>
          ) : (
            <ItemsEditor items={form.items} onChange={(items) => set({ items })} catalog={catalog} mode="invoice" />
          )}
          <div className="ds-form-grid sales-plan-fields">
            <label className="ds-field">
              Discount ($)
              <input type="number" min="0" step="0.01" disabled={closed} value={form.discount} onChange={(e) => set({ discount: e.target.value })} />
            </label>
            <label className="ds-field">
              Sales tax (%)
              <input type="number" min="0" step="0.001" disabled={closed} value={form.tax_rate} onChange={(e) => set({ tax_rate: e.target.value })} />
            </label>
          </div>
          <dl className="ds-totals">
            <div>
              <dt>Subtotal</dt>
              <dd>{formatMoney(totals.subtotal)}</dd>
            </div>
            {totals.discount > 0 && (
              <div>
                <dt>Discount</dt>
                <dd>−{formatMoney(totals.discount)}</dd>
              </div>
            )}
            {totals.tax > 0 && (
              <div>
                <dt>Tax</dt>
                <dd>{formatMoney(totals.tax)}</dd>
              </div>
            )}
            <div>
              <dt>Total</dt>
              <dd>{formatMoney(totals.total)}</dd>
            </div>
          </dl>
          {initial.technician_note && (
            <div className="ds-callout">
              <Icon name="wrench" size={16} />
              <div>
                <b>Technician note</b>
                <p>{initial.technician_note}</p>
              </div>
            </div>
          )}
          <div className="ds-form-actions sales-actions ds-sticky-actions">
            {initial.id && !closed && (
              <button className="ds-btn ds-btn-ghost ds-danger-text" onClick={cancel} disabled={Boolean(busy)}>
                Cancel job
              </button>
            )}
            {initial.id && initial.status === "cancelled" && (
              <button className="ds-btn ds-btn-ghost ds-danger-text" onClick={remove} disabled={Boolean(busy)}>
                Delete
              </button>
            )}
            {closed && initial.status === "cancelled" && (
              <button className="ds-btn" onClick={reopen}>
                Reopen
              </button>
            )}
            {initial.id && (closed || initial.archived_at) && (
              <ArchiveRecordButton table="jobs" row={initial} label={initial.title || "the job"} showToast={showToast} reload={reload} onArchived={onClose} />
            )}
            <span className="sales-spacer" />
            <button className="ds-btn ds-btn-primary" onClick={() => void save()} disabled={Boolean(busy)}>
              {busy === "save" ? "Saving…" : initial.id ? "Save" : "Create job"}
            </button>
          </div>
        </div>
      </aside>
      {recordingDeposit && (
        <RecordPaymentDialog
          title="Record a deposit"
          intro={`${initial.title} · ${formatMoney(depositOwedCents(initial))} deposit owed. Card deposits paid from the customer's estimate link are recorded automatically.`}
          owedCents={depositOwedCents(initial)}
          button="Record deposit"
          close={() => setRecordingDeposit(false)}
          submit={(body: any) => salesCall({ action: "record_deposit", job_id: initial.id, ...body })}
          done={async (message: string) => {
            setRecordingDeposit(false);
            showToast(message);
            await onSaved(initial.id);
          }}
        />
      )}
    </div>
  );
}
