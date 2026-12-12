"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Invoices: one-time jobs (drafted when a job is done) and extras for anyone,
// paid by card from a private link or marked paid by cash/check. Plan
// payments that Stripe charges automatically are listed on their own tab.
import { companyToday } from "./company-time.mjs";
import { fetchAll } from "./fetch-all";
import { useEffect, useState } from "react";
import DrawerBack from "./drawer-back";
import { FollowupPanel } from "./followup-settings";
import { draftKey, readDraft, resumeFrom, useFormDraft } from "./form-draft";
import { supabase as db } from "./supabase";
import { openRecord, useOpenTarget } from "./admin-links";
import { Icon } from "./theme/icons";
import { AllCheck, ArchivedToggle, ExportButton, RowCheck, SavedViews, SortSelect, SortTh, downloadCsv, isArchived, sortRows, useSelection, type CsvColumn, type SortState } from "./list-tools";
import { ArchiveRecordButton, RecordBulkBar } from "./people-tools";
import { rememberRecent } from "./recent-records";
import { Empty, PageHead, Stat, StatusPill } from "./theme/ui";
import { balanceCents, formatMoney, invoiceShownStatus, invoiceTotals } from "../supabase/functions/_shared/sales-math.mjs";
import {
  addDays,
  CustomerPicker,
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
  useCatalog,
  useCustomers,
  useSalesSettings,
} from "./sales-shared";

type Props = { organizationId: string; showToast: (s: string) => void; navigate: (s: string) => void };

const FILTERS = [
  ["unpaid", "Unpaid"],
  ["overdue", "Overdue"],
  ["draft", "Drafts"],
  ["paid", "Paid"],
  ["void", "Voided"],
  ["all", "All"],
] as const;

export default function InvoicesAdmin({ organizationId, showToast, navigate }: Props) {
  const [tab, setTab] = useState<"invoices" | "plan">("invoices"),
    [rows, setRows] = useState<any[]>([]),
    [planPayments, setPlanPayments] = useState<any[]>([]),
    [loading, setLoading] = useState(true),
    [needsSql, setNeedsSql] = useState(false),
    [filter, setFilter] = useState<string>("unpaid"),
    [search, setSearch] = useState(""),
    [editing, setEditing] = useState<any>(null),
    [showArchived, setShowArchived] = useState(false),
    [sort, setSort] = useState<SortState>(null);
  const { customers, reload } = useCustomers(organizationId);
  const { settings, loaded: settingsLoaded } = useSalesSettings(organizationId);
  const catalog = useCatalog(organizationId);
  // A link from another screen opens that exact invoice.
  useOpenTarget("Invoices", !loading, (target) => {
    if (target.create) {
      setTab("invoices");
      return setEditing({ tax_rate: settings.tax_rate, items: [], message: settings.invoice_message || "" });
    }
    const row = target.recordId && rows.find((x: any) => x.id === target.recordId);
    if (row) setEditing(row);
  });
  const load = async () => {
    const [inv, pay] = await Promise.all([
      fetchAll(() =>
        db
          .from("invoices")
          .select("*,members(id,first_name,last_name,email,phone),jobs(title,scheduled_start),payments(id,amount,method,status,paid_at,description,hosted_invoice_url)")
          .eq("organization_id", organizationId)
          .order("created_at", { ascending: false })
          .order("id"),
      ),
      db
        .from("payments")
        .select("*,members(first_name,last_name),service_agreements(title)")
        .eq("organization_id", organizationId)
        .is("invoice_id", null)
        // A deposit paid before its job is done belongs to the job, not to a plan.
        .is("job_id", null)
        .order("created_at", { ascending: false })
        .limit(500),
    ]);
    if (missingTable(inv.error)) setNeedsSql(true);
    else if (inv.error) showToast(`Invoices could not be loaded: ${inv.error.message}`);
    setRows(inv.data || []);
    setPlanPayments(pay.data || []);
    setLoading(false);
    return inv.data || [];
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // Bring back a invoice that was left unsaved.
    const draft = readDraft(draftKey("invoice", organizationId));
    if (draft) {
      setEditing(resumeFrom(draft));
      showToast("Picked up the invoice you were working on.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);
  const today = todayKey();
  const shownStatus = (i: any) => invoiceShownStatus(i, today);
  const unpaid = rows.filter((i) => ["sent", "viewed", "overdue"].includes(shownStatus(i)) && !isArchived(i));
  const overdue = rows.filter((i) => shownStatus(i) === "overdue");
  const month = today.slice(0, 7);
  const paidMonth = rows.filter((i) => i.status === "paid" && (i.paid_at ? companyToday(new Date(i.paid_at)).slice(0, 7) : "") === month);
  const planMonth = planPayments.filter((p) => p.status === "paid" && companyToday(new Date(p.paid_at || p.created_at)).slice(0, 7) === month);
  const archivedCount = rows.filter(isArchived).length;
  const shown = sortRows(
    rows.filter((i) => {
      if (isArchived(i) !== showArchived) return false;
      const s = shownStatus(i);
      if (filter === "unpaid" && !["sent", "viewed", "overdue"].includes(s)) return false;
      if (!["all", "unpaid"].includes(filter) && s !== filter) return false;
      const q = search.trim().toLowerCase();
      return !q || `${i.number} ${i.title} ${personName(i.members)} ${i.members?.email || ""} ${i.members?.phone || ""}`.toLowerCase().includes(q);
    }),
    sort,
    {
      number: (i) => Number(i.number) || 0,
      customer: (i) => `${i.members?.last_name || ""} ${i.members?.first_name || ""}`.trim().toLowerCase() || null,
      due: (i) => i.due_date || null,
      amount: (i) => Number(i.total || 0),
      status: (i) => shownStatus(i),
    },
  );
  const sel = useSelection(shown.map((i) => i.id));
  const viewState = { search, filter, showArchived, sort };
  const applyView = (v: any) => {
    setSearch(String(v.search || ""));
    setFilter(String(v.filter || "unpaid"));
    setShowArchived(Boolean(v.showArchived));
    setSort((v.sort as SortState) || null);
  };
  const csvColumns: CsvColumn<any>[] = [
    ["Number", (i) => i.number],
    ["Title", (i) => i.title],
    ["Customer", (i) => personName(i.members)],
    ["Email", (i) => i.members?.email],
    ["Phone", (i) => i.members?.phone],
    ["Issued", (i) => i.issued_on],
    ["Due", (i) => i.due_date],
    ["Status", (i) => shownStatus(i)],
    ["Total", (i) => Number(i.total || 0).toFixed(2)],
    ["Paid", (i) => Number(i.amount_paid || 0).toFixed(2)],
    ["Balance", (i) => (balanceCents(i) / 100).toFixed(2)],
    ["Paid on", (i) => String(i.paid_at || "").slice(0, 10)],
    ["Paid by", (i) => i.paid_method],
  ];
  if (needsSql)
    return (
      <section className="ds-page">
        <PageHead title="Invoices" />
        <p className="sales-warn">{NEEDS_SQL}</p>
      </section>
    );
  return (
    <section className="ds-page sales-page">
      <PageHead
        title="Invoices"
        subtitle="One-time jobs and extras, plus every automatic service plan payment."
        actions={
          <button className="ds-btn ds-btn-primary" onClick={() => setEditing({ tax_rate: settings.tax_rate, items: [], message: settings.invoice_message || "" })}>
            <Icon name="plus" size={16} />
            New invoice
          </button>
        }
      />
      <div className="ds-stats">
        <Stat label="Unpaid" value={money(unpaid.reduce((s, i) => s + balanceCents(i) / 100, 0))} sub={`${unpaid.length} invoice${unpaid.length === 1 ? "" : "s"}`} onClick={() => { setTab("invoices"); setFilter("unpaid"); }} />
        <Stat label="Overdue" value={money(overdue.reduce((s, i) => s + balanceCents(i) / 100, 0))} sub={`${overdue.length} past due`} tone={overdue.length ? "bad" : undefined} onClick={() => { setTab("invoices"); setFilter("overdue"); }} />
        <Stat label="Invoices paid this month" value={money(paidMonth.reduce((s, i) => s + Number(i.total || 0), 0))} sub={`${paidMonth.length} paid`} onClick={() => { setTab("invoices"); setFilter("paid"); }} />
        <Stat label="Plan payments this month" value={money(planMonth.reduce((s, p) => s + Number(p.amount || 0), 0))} sub={`${planMonth.length} charged automatically`} onClick={() => setTab("plan")} />
      </div>
      <div className="ds-tabs" role="tablist" aria-label="Invoice type">
        <button role="tab" aria-selected={tab === "invoices"} className={tab === "invoices" ? "active" : ""} onClick={() => setTab("invoices")}>
          One-time and extras
        </button>
        <button role="tab" aria-selected={tab === "plan"} className={tab === "plan" ? "active" : ""} onClick={() => setTab("plan")}>
          Service plan payments
        </button>
      </div>
      {tab === "invoices" ? (
        <section className="ds-card ds-card-flush">
          <div className="ds-toolbar">
            <input className="ds-search" aria-label="Search invoices" placeholder="Search number, customer or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
            <div className="ds-seg" role="group" aria-label="Filter invoices">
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
                ["due", "due date (soonest)", "asc"],
                ["amount", "amount (biggest first)", "desc"],
                ["customer", "customer A–Z", "asc"],
              ]}
            />
            <span className="ds-card-meta">{shown.length} shown</span>
            <span className="lt-spacer" />
            <ArchivedToggle on={showArchived} set={setShowArchived} count={archivedCount} />
            <SavedViews list="invoices" organizationId={organizationId} current={viewState} onApply={applyView} />
            <ExportButton
              onClick={() => {
                downloadCsv("invoices", csvColumns, shown);
                showToast(`Exported ${shown.length} ${shown.length === 1 ? "invoice" : "invoices"}.`);
              }}
            />
          </div>
          <RecordBulkBar
            sel={sel}
            rows={shown}
            table="invoices"
            noun={["invoice", "invoices"]}
            csvName="invoices"
            csvColumns={csvColumns}
            showingArchived={showArchived}
            showToast={showToast}
            reload={load}
            archivable={(i) => ["paid", "void"].includes(i.status)}
            blockedNote="Only paid or voided invoices can be archived, so nothing unpaid gets hidden."
          />
          {loading ? (
            <Empty>Loading invoices…</Empty>
          ) : shown.length ? (
            <div className="ds-table-wrap">
              <table className="ds-table sales-table">
                <thead>
                  <tr>
                    <SortTh k="number" sort={sort} setSort={setSort} firstDir="desc" lead={<AllCheck sel={sel} />}>
                      Invoice
                    </SortTh>
                    <SortTh k="customer" sort={sort} setSort={setSort}>
                      Customer
                    </SortTh>
                    <SortTh k="due" sort={sort} setSort={setSort}>
                      Due
                    </SortTh>
                    <SortTh k="amount" sort={sort} setSort={setSort} className="ds-num" firstDir="desc">
                      Amount
                    </SortTh>
                    <SortTh k="status" sort={sort} setSort={setSort}>
                      Status
                    </SortTh>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((i) => (
                    <tr key={i.id} className={`ds-clickable${sel.has(i.id) ? " is-picked" : ""}${isArchived(i) ? " is-archived" : ""}`} onClick={() => setEditing(i)}>
                      <td>
                        <RowCheck sel={sel} id={i.id} label={`invoice #${i.number}`} />
                        <b>#{i.number}</b>
                        {isArchived(i) && <span className="lt-archived-pill">Archived</span>}
                        <span className="ds-cell-sub">{i.title}</span>
                      </td>
                      <td>
                        {personName(i.members)}
                        <span className="ds-cell-sub">{i.members?.email}</span>
                      </td>
                      <td>
                        {i.due_date ? shortDate(i.due_date) : "—"}
                        <span className="ds-cell-sub">{i.sent_at ? `Sent ${shortDate(i.sent_at)}` : "Not sent"}</span>
                      </td>
                      <td className="ds-num">
                        {money(i.total)}
                        {Number(i.amount_paid) > 0 && i.status !== "paid" && <span className="ds-cell-sub">{money(balanceCents(i) / 100)} left</span>}
                      </td>
                      <td>
                        <StatusPill status={shownStatus(i)} />
                        {i.status === "paid" && <span className="ds-cell-sub">{i.paid_method === "card" ? "Card" : i.paid_method ? i.paid_method[0].toUpperCase() + i.paid_method.slice(1) : ""} · {shortDate(i.paid_at)}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>
              <b>{showArchived ? "No archived invoices." : rows.length ? "No invoices match." : "No invoices yet"}</b>
              <br />
              {rows.length ? "Try another filter." : "When a one-time job is marked done its invoice is drafted here. You can also make one by hand."}
            </Empty>
          )}
        </section>
      ) : (
        <section className="ds-card ds-card-flush">
          {planPayments.length ? (
            <div className="ds-table-wrap">
              <table className="ds-table sales-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Member</th>
                    <th>For</th>
                    <th className="ds-num">Amount</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {planPayments.map((p) => (
                    <tr key={p.id}>
                      <td>{shortDate(p.paid_at || p.created_at)}</td>
                      <td>{personName(p.members)}</td>
                      <td>
                        {p.description || p.service_agreements?.title || "Plan payment"}
                        {p.failure_message && <span className="ds-cell-sub ds-tone-bad">{p.failure_message}</span>}
                      </td>
                      <td className="ds-num">{money(p.amount)}</td>
                      <td>
                        <StatusPill status={p.status} />
                        {p.hosted_invoice_url && (
                          <a className="ds-cell-sub ds-link" href={p.hosted_invoice_url} target="_blank" rel="noreferrer">
                            Receipt
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>
              <b>No plan payments yet</b>
              <br />
              When members add a card to their plan, Stripe charges them automatically and each payment shows here.{" "}
              <button className="ds-link" onClick={() => navigate("Payments")}>
                Payment settings
              </button>
            </Empty>
          )}
        </section>
      )}
      {editing && settingsLoaded && (
        <InvoiceEditor
          organizationId={organizationId}
          initial={editing}
          customers={customers}
          reloadCustomers={reload}
          catalog={catalog}
          settings={settings}
          showToast={showToast}
          onSaved={async (id: string) => {
            const next = await load();
            const fresh = next.find((x: any) => x.id === id);
            if (fresh) setEditing(fresh);
          }}
          onClose={() => {
            setEditing(null);
            void load();
          }}
          reload={load}
        />
      )}
    </section>
  );
}

function InvoiceEditor({ organizationId, initial, customers, reloadCustomers, catalog, settings, showToast, onSaved, onClose, reload }: any) {
  const locked = ["paid", "void"].includes(initial.status);
  useEffect(() => {
    if (initial.id) rememberRecent({ kind: "invoice", id: initial.id, title: `Invoice #${initial.number ?? "—"} · ${initial.title || "Invoice"}`, sub: ["Invoice", personName(initial.members)].filter(Boolean).join(" · ") });
  }, [initial.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [form, setForm] = useState<any>(() => initial.__draft?.value ?? ({
    id: initial.id || "",
    member_id: initial.member_id || "",
    title: initial.title || "Invoice",
    items: initial.items || [],
    discount: Number(initial.discount) || "",
    tax_rate: initial.tax_rate ?? settings.tax_rate ?? 0,
    due_date: initial.due_date || "",
    message: initial.message || "",
    // null on a saved invoice means "the company's default terms".
    terms: initial.terms ?? settings.invoice_terms ?? "",
    internal_notes: initial.internal_notes || "",
  }));
  const draft = useFormDraft(["paid", "void"].includes(initial.status) ? null : draftKey("invoice", organizationId), form, initial);
  const [busy, setBusy] = useState(""),
    [sending, setSending] = useState(false),
    [previewing, setPreviewing] = useState<any>(null),
    [paying, setPaying] = useState(false);
  const brand = useOrgBrand(organizationId);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !sending && !paying && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  /** Closing on purpose drops the draft; unsaved changes ask first. */
  const close = (fromBackdrop = false) => {
    if (busy) return;
    if (draft.dirty) {
      if (fromBackdrop) return;
      if (!window.confirm("Close this invoice? Changes you haven't saved will be lost.")) return;
    }
    draft.discard();
    onClose();
  };
  const set = (changes: any) => setForm((f: any) => ({ ...f, ...changes }));
  const totals = invoiceTotals(form.items, Number(form.tax_rate) || 0, Number(form.discount) || 0);
  const customer = customers.find((c: any) => c.id === form.member_id) || initial.members;
  const shown = invoiceShownStatus(initial, todayKey());
  const save = async (quiet = false) => {
    if (!form.member_id) {
      showToast("Choose a customer first.");
      return "";
    }
    const items = form.items.filter((i: any) => String(i.name || "").trim()).map(({ optional: _o, ...i }: any) => i);
    if (!items.length) {
      showToast("Add at least one line.");
      return "";
    }
    setBusy("save");
    const row = {
      organization_id: organizationId,
      member_id: form.member_id,
      title: String(form.title || "").trim() || "Invoice",
      items,
      discount: totals.discount / 100,
      tax_rate: Number(form.tax_rate) || 0,
      subtotal: totals.subtotal / 100,
      tax: totals.tax / 100,
      total: totals.total / 100,
      due_date: form.due_date || null,
      message: String(form.message || "").trim() || null,
      internal_notes: String(form.internal_notes || "").trim() || null,
      terms: String(form.terms ?? "").trim(),
    };
    const { data, error, missing } = await saveSalesRow("invoices", form.id, row, ["terms"]);
    if (missing.length) showToast("Saved, but terms need the database update (supabase/migrations/20261229100000_estimate_invoice_terms.sql).");
    setBusy("");
    if (error || !data) {
      showToast(`The invoice could not be saved: ${error?.message || "unknown error"}`);
      return "";
    }
    set({ id: data.id });
    draft.markSaved({ ...form, id: data.id });
    if (!quiet) showToast("Invoice saved.");
    await onSaved(data.id);
    return data.id as string;
  };
  const startSend = async () => {
    if (totals.total <= 0) return showToast("The total has to be above $0.");
    const id = await save(true);
    if (id) {
      setPreviewing(null);
      setSending(true);
    }
  };
  // Send always shows the customer's invoice first; Send on the preview sends it.
  const reviewThenSend = () => {
    if (totals.total <= 0) return showToast("The total has to be above $0.");
    if (!form.member_id) return void startSend();
    setPreviewing(previewData());
  };
  /** What the customer's invoice page will show, built from this draft (nothing is saved or sent). */
  const previewData = () => {
    const due = form.due_date || (initial.status && initial.status !== "draft" ? initial.due_date : addDays(todayKey(), settings.invoice_due_days ?? 7));
    return {
      organization: brand || { name: "" },
      customer: { first_name: customer?.first_name || "Customer", last_name: customer?.last_name || "" },
      invoice: {
        number: initial.number || "",
        title: String(form.title || "").trim() || "Invoice",
        status: initial.status === "paid" ? "paid" : "sent",
        items: form.items.filter((i: any) => String(i.name || "").trim()),
        discount: totals.discount / 100,
        tax_rate: Number(form.tax_rate) || 0,
        subtotal: totals.subtotal / 100,
        tax: totals.tax / 100,
        total: totals.total / 100,
        amount_paid: Number(initial.amount_paid) || 0,
        issued_on: initial.issued_on || todayKey(),
        due_date: due,
        message: String(form.message || "").trim() || null,
        terms: String(form.terms ?? "").trim() || null,
        paid_at: initial.paid_at || null,
        paid_method: initial.paid_method || null,
      },
      can_pay_by_card: true,
    };
  };
  const voidIt = async () => {
    if (!window.confirm(`Void invoice #${initial.number}? The customer's link will say nothing is owed.`)) return;
    const { error } = await db.from("invoices").update({ status: "void", voided_at: new Date().toISOString() }).eq("id", initial.id);
    if (error) return showToast(`It could not be voided: ${error.message}`);
    showToast("Invoice voided.");
    await onSaved(initial.id);
  };
  const remove = async () => {
    // A deposit or payment on it would lose track of that money.
    if (Number(initial.deposit_applied || 0) > 0 || Number(initial.amount_paid || 0) > 0)
      return showToast("This invoice holds a deposit or a payment, so it can't be deleted. Change its lines instead, or void it.");
    if (!window.confirm(`Delete draft invoice #${initial.number}?`)) return;
    const { error } = await db.from("invoices").delete().eq("id", initial.id);
    if (error) return showToast(`It could not be deleted: ${error.message}`);
    showToast("Draft deleted.");
    draft.discard();
    onClose();
  };
  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close invoice" onClick={() => close(true)} />
      <aside className="ds-drawer sales-drawer" role="dialog" aria-modal="true" aria-labelledby="invoice-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" aria-label="Close invoice" onClick={() => close()}>
          <DrawerBack close={() => close()} />
        </button>
        <div className="ds-drawer-body">
          <div className="ds-drawer-head">
            {initial.status && <StatusPill status={shown} />}
            <h2 id="invoice-title">{initial.number ? `Invoice #${initial.number}` : "New invoice"}</h2>
            <p>
              {initial.jobs?.title ? `For the one-time job "${initial.jobs.title}". ` : ""}
              {initial.status === "paid"
                ? `Paid ${shortDate(initial.paid_at)}${initial.paid_method ? ` by ${initial.paid_method}` : ""}.`
                : initial.sent_at
                  ? `Sent ${shortDate(initial.sent_at)}${initial.viewed_at ? `, opened ${shortDate(initial.viewed_at)}` : ""}.`
                  : "Not sent yet."}
            </p>
          </div>
          {!locked && initial.id && (
            <div className="rs-detail-actions">
              <button className="ds-btn ds-btn-primary" onClick={reviewThenSend} disabled={Boolean(busy)}>
                <Icon name="inbox" size={16} />
                {initial.status === "draft" ? "Send" : "Resend"}
              </button>
              <button className="ds-btn" onClick={() => setPaying(true)} disabled={Boolean(busy)}>
                <Icon name="check" size={16} />
                Mark paid
              </button>
            </div>
          )}
          {initial.id && <FollowupPanel kind="invoice" record={initial} organizationId={organizationId} showToast={showToast} />}
          <h3 className="sales-section">Customer</h3>
          {initial.id ? (
            <p>
              {personName(customer)} · {customer?.email}
            </p>
          ) : (
            <CustomerPicker
              organizationId={organizationId}
              customers={customers}
              value={form.member_id}
              reload={reloadCustomers}
              showToast={showToast}
              onChange={(member_id: string) => set({ member_id })}
            />
          )}
          <div className="ds-form-grid" style={{ marginTop: 14 }}>
            <label className="ds-field">
              Title
              <input value={form.title} disabled={locked} onChange={(e) => set({ title: e.target.value })} />
            </label>
            <label className="ds-field">
              Due date
              <input type="date" value={form.due_date || ""} disabled={locked} onChange={(e) => set({ due_date: e.target.value })} />
              {!form.due_date && !locked && <small>Set when sent: {settings.invoice_due_days ? `${settings.invoice_due_days} days later (${shortDate(addDays(todayKey(), settings.invoice_due_days))})` : "due on receipt"}.</small>}
            </label>
          </div>
          <h3 className="sales-section">Lines</h3>
          {locked ? (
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
              <input type="number" min="0" step="0.01" disabled={locked} value={form.discount} onChange={(e) => set({ discount: e.target.value })} />
            </label>
            <label className="ds-field">
              Sales tax (%)
              <input type="number" min="0" step="0.001" disabled={locked} value={form.tax_rate} onChange={(e) => set({ tax_rate: e.target.value })} />
            </label>
            <label className="ds-field wide">
              Note to the customer
              <textarea rows={3} disabled={locked} value={form.message} onChange={(e) => set({ message: e.target.value })} />
            </label>
            <label className="ds-field wide">
              Terms
              <textarea
                rows={4}
                disabled={locked}
                value={form.terms ?? ""}
                onChange={(e) => set({ terms: e.target.value })}
                placeholder="Shown at the bottom of their invoice. Set the usual terms in Settings > Price book."
              />
            </label>
            <label className="ds-field wide">
              Private note (team only)
              <input value={form.internal_notes} disabled={locked} onChange={(e) => set({ internal_notes: e.target.value })} />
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
            {Number(initial.deposit_applied) > 0 && (
              <div>
                <dt>Deposit paid</dt>
                <dd>{money(initial.deposit_applied)}</dd>
              </div>
            )}
            {Number(initial.amount_paid) - Number(initial.deposit_applied || 0) > 0.004 && (
              <div>
                <dt>Paid</dt>
                <dd>{money(Number(initial.amount_paid) - Number(initial.deposit_applied || 0))}</dd>
              </div>
            )}
          </dl>
          {(initial.payments || []).length > 0 && (
            <>
              <h3 className="sales-section">Payments</h3>
              <ul className="sales-payments">
                {initial.payments.map((p: any) => (
                  <li key={p.id}>
                    <span>
                      {shortDate(p.paid_at)} · {p.method === "card" ? (String(p.description || "").startsWith("Deposit") ? "Card deposit" : "Card") : p.description}
                    </span>
                    <b>{money(p.amount)}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="ds-form-actions sales-actions ds-sticky-actions">
            {initial.id && initial.status === "draft" && (
              <button className="ds-btn ds-btn-ghost ds-danger-text" onClick={remove}>
                Delete draft
              </button>
            )}
            {initial.id && ["sent", "viewed"].includes(initial.status) && Number(initial.amount_paid) === 0 && (
              <button className="ds-btn ds-btn-ghost ds-danger-text" onClick={voidIt}>
                Void
              </button>
            )}
            {initial.id && (locked || initial.archived_at) && (
              <ArchiveRecordButton table="invoices" row={initial} label={`invoice #${initial.number ?? ""}`} showToast={showToast} reload={reload} onArchived={onClose} />
            )}
            <span className="sales-spacer" />
            <button className="ds-btn" onClick={() => setPreviewing(previewData())} disabled={Boolean(busy) || !form.member_id}>
              <Icon name="photo" size={16} />
              Preview
            </button>
            {!locked && (
              <button className="ds-btn ds-btn-primary" onClick={() => void save()} disabled={Boolean(busy)}>
                {busy === "save" ? "Saving…" : initial.id ? "Save" : "Create invoice"}
              </button>
            )}
          </div>
        </div>
      </aside>
      {previewing && (
        <PreviewDialog kind="invoice" payload={previewing} onClose={() => setPreviewing(null)} onSend={locked || totals.total <= 0 ? undefined : startSend} />
      )}
      {sending && (
        <SendDialog
          title={`Send invoice #${initial.number || ""}`}
          customer={customer}
          onClose={() => {
            setSending(false);
            void onSaved(form.id);
          }}
          send={async (how, requested) => {
            const { data, error } = await salesCall({
              action: "send_invoice",
              invoice_id: form.id,
              delivery: how,
              customer_requested_text: requested,
              origin: window.location.origin,
            });
            return error ? { error } : data;
          }}
        />
      )}
      {paying && (
        <MarkPaid
          invoice={initial}
          close={() => setPaying(false)}
          done={async (message: string) => {
            setPaying(false);
            showToast(message);
            await onSaved(initial.id);
          }}
        />
      )}
    </div>
  );
}

function MarkPaid({ invoice, close, done }: any) {
  return (
    <RecordPaymentDialog
      title="Record a payment"
      intro={`Invoice #${invoice.number} · ${formatMoney(balanceCents(invoice))} owed. Card payments made from the customer's link are recorded automatically.`}
      owedCents={balanceCents(invoice)}
      close={close}
      done={done}
      submit={(body: any) => salesCall({ action: "mark_paid", invoice_id: invoice.id, ...body })}
    />
  );
}

/** Cash, check or another payment taken by hand (an invoice, or a job's deposit). */
export function RecordPaymentDialog({ title, intro, owedCents, submit, close, done, button = "Record payment" }: any) {
  const owed = owedCents / 100;
  const [method, setMethod] = useState("cash"),
    [amount, setAmount] = useState(String(owed.toFixed(2))),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const go = async () => {
    setBusy(true);
    setError("");
    const { data, error } = await submit({ method, amount: Number(amount), note: note.trim() || undefined });
    setBusy(false);
    if (error) return setError(error);
    await done(data.message);
  };
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={() => !busy && close()} />
      <div className="ds-modal sales-send" role="dialog" aria-modal="true" aria-labelledby="mark-paid-title">
        <div className="ds-modal-head">
          <h2 id="mark-paid-title">{title}</h2>
          <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn" aria-label="Close" onClick={() => !busy && close()}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <p className="ds-note">{intro}</p>
        <div className="ds-form-grid">
          <label className="ds-field">
            Paid by
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="cash">Cash</option>
              <option value="check">Check</option>
              <option value="other">Other (Venmo, Zelle…)</option>
            </select>
          </label>
          <label className="ds-field">
            Amount ($)
            <input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label className="ds-field wide">
            Note
            <input placeholder={method === "check" ? "Check number" : "Optional"} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
        {error && <p className="sales-send-result is-bad">{error}</p>}
        <div className="ds-form-actions">
          <button className="ds-btn" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button className="ds-btn ds-btn-primary" onClick={go} disabled={busy || !(Number(amount) > 0)}>
            {busy ? "Saving…" : button}
          </button>
        </div>
      </div>
    </div>
  );
}
