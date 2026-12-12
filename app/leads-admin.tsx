"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Leads: quote requests from the company's public form (/quote/<slug>) and
// people staff typed in after a call. Stages: New, Contacted, Quoted, Won,
// Lost. A lead becomes a customer (or member) in one tap, and its stage then
// follows its estimate (database trigger): an estimate makes it Quoted,
// approval makes it Won, a decline makes it Lost.
import { useEffect, useMemo, useState } from "react";
import AddressInput from "./address-input";
import DrawerBack from "./drawer-back";
import { supabase as db } from "./supabase";
import { openRecord, useOpenTarget } from "./admin-links";
import { Icon } from "./theme/icons";
import { Empty, PageHead, Stat, StatusPill } from "./theme/ui";
import { emptyNewExtras, saveNewCustomerExtras, useLeadSources } from "./customer-profile";
import { findExistingPerson, markOneTimeCustomer, parseSquareFeet, personName, saveSquareFeet, shortDate, useCatalog, useCustomers } from "./sales-shared";
import { screenAvailable, type BusinessFeatures } from "./business-features";
import "./sales.css";
import "./leads.css";
import { AllCheck, ArchivedToggle, ExportButton, FilterSelect, RowCheck, SavedViews, SortSelect, SortTh, distinct, downloadCsv, isArchived, sortRows, useSelection, type CsvColumn, type SortState } from "./list-tools";
import { ArchiveRecordButton, RecordBulkBar } from "./people-tools";
import { rememberRecent } from "./recent-records";
import { TasksCard } from "./tasks";

type Props = {
  organizationId: string;
  portalSlug: string;
  companyName: string;
  features: BusinessFeatures;
  showToast: (s: string) => void;
  navigate: (section: string) => void;
};

export const LEADS_SQL = "supabase/migrations/20270108100000_leads_quote_form.sql";
const missingLeads = (msg?: string) => /leads|quote_form|care_admin_lead_customer|schema cache|does not exist/i.test(msg || "");

type Tone = "ok" | "warn" | "bad" | "info" | "idle" | "brand";
export const STAGES: { key: string; label: string; tone: Tone; hint: string }[] = [
  { key: "new", label: "New", tone: "warn", hint: "Not contacted yet" },
  { key: "contacted", label: "Contacted", tone: "info", hint: "Talking, no estimate yet" },
  { key: "quoted", label: "Quoted", tone: "brand", hint: "Estimate written" },
  { key: "won", label: "Won", tone: "ok", hint: "Approved or signed" },
  { key: "lost", label: "Lost", tone: "bad", hint: "Declined or went cold" },
];
const stageOf = (k: string) => STAGES.find((s) => s.key === k) || STAGES[0];
const OPEN = ["new", "contacted", "quoted"];

export const leadName = (l: any) => `${l?.first_name || ""} ${l?.last_name || ""}`.trim() || "No name";
const leadPlace = (l: any) => [l?.address_line1, l?.city].filter(Boolean).join(", ");

export function ago(iso?: string | null) {
  if (!iso) return "";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  return shortDate(iso);
}

export const quoteFormUrl = (slug: string, source?: string) => {
  const origin = typeof window === "undefined" ? "https://app.rewashclub.com" : window.location.origin;
  return `${origin}/quote/${slug}${source ? `?source=${encodeURIComponent(source)}` : ""}`;
};

export default function LeadsAdmin({ organizationId, portalSlug, companyName, features, showToast, navigate }: Props) {
  const [rows, setRows] = useState<any[]>([]),
    [loading, setLoading] = useState(true),
    [needsSql, setNeedsSql] = useState(false),
    [filter, setFilter] = useState<string>("open"),
    [search, setSearch] = useState(""),
    [open, setOpen] = useState<any>(null),
    [sharing, setSharing] = useState(false),
    [sourceFilter, setSourceFilter] = useState(""),
    [serviceFilter, setServiceFilter] = useState(""),
    [showArchived, setShowArchived] = useState(false),
    [sort, setSort] = useState<SortState>(null);
  const { customers, reload: reloadCustomers } = useCustomers(organizationId);
  const load = async () => {
    const { data, error } = await db.from("leads").select("*").eq("organization_id", organizationId).order("created_at", { ascending: false }).limit(1000);
    if (error) {
      setNeedsSql(missingLeads(error.message));
      if (!missingLeads(error.message)) showToast(`Leads could not be loaded: ${error.message}`);
      setRows([]);
      setLoading(false);
      return [];
    }
    setNeedsSql(false);
    setRows(data || []);
    setLoading(false);
    return data || [];
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);
  useOpenTarget("Leads", !loading, (target) => {
    if (target.create) return setOpen({});
    const row = target.recordId && rows.find((x) => x.id === target.recordId);
    if (row) setOpen(row);
  });

  const live = useMemo(() => rows.filter((r) => !isArchived(r)), [rows]);
  const archivedCount = rows.length - live.length;
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of live) c[r.status] = (c[r.status] || 0) + 1;
    return c;
  }, [live]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter(
      (r) =>
        isArchived(r) === showArchived &&
        (filter === "all" || (filter === "open" ? OPEN.includes(r.status) : r.status === filter)) &&
        (!sourceFilter || (r.lead_source || (r.origin === "form" ? "Quote form" : "Added by you")) === sourceFilter) &&
        (!serviceFilter || (r.services || []).includes(serviceFilter)) &&
        (!q ||
          `${leadName(r)} ${r.email || ""} ${r.phone || ""} ${String(r.phone || "").replace(/\D/g, "")} ${leadPlace(r)} ${(r.services || []).join(" ")} ${r.lead_source || ""}`.toLowerCase().includes(q)),
    );
    return sortRows(list, sort, {
      name: (r) => `${r.last_name || ""} ${r.first_name || ""}`.trim().toLowerCase() || null,
      wants: (r) => (r.services || []).join(", ").toLowerCase() || null,
      source: (r) => String(r.lead_source || "").toLowerCase() || null,
      created: (r) => r.created_at,
      stage: (r) => STAGES.findIndex((s) => s.key === r.status),
    });
  }, [rows, filter, search, sourceFilter, serviceFilter, showArchived, sort]);
  const sel = useSelection(shown.map((r) => r.id));
  const sourceOptions = useMemo(() => distinct(rows.map((r) => r.lead_source || (r.origin === "form" ? "Quote form" : "Added by you"))), [rows]);
  const serviceOptions = useMemo(() => distinct(rows.flatMap((r) => r.services || [])), [rows]);
  const viewState = { search, filter, sourceFilter, serviceFilter, showArchived, sort };
  const applyView = (v: any) => {
    setSearch(String(v.search || ""));
    setFilter(String(v.filter || "open"));
    setSourceFilter(String(v.sourceFilter || ""));
    setServiceFilter(String(v.serviceFilter || ""));
    setShowArchived(Boolean(v.showArchived));
    setSort((v.sort as SortState) || null);
  };
  const csvColumns: CsvColumn<any>[] = [
    ["First name", (r) => r.first_name],
    ["Last name", (r) => r.last_name],
    ["Email", (r) => r.email],
    ["Phone", (r) => r.phone],
    ["Address", (r) => r.address_line1],
    ["City", (r) => r.city],
    ["State", (r) => r.state],
    ["ZIP", (r) => r.postal_code],
    ["Wants", (r) => r.services || []],
    ["Message", (r) => r.message],
    ["Source", (r) => r.lead_source || (r.origin === "form" ? "Quote form" : "Added by you")],
    ["Stage", (r) => stageOf(r.status).label],
    ["Came in", (r) => String(r.created_at || "").slice(0, 10)],
    ["Said yes to texts", (r) => (r.sms_consent ? "Yes" : "")],
  ];
  const bulkStage = async (status: string) => {
    const ids = shown.filter((r) => sel.has(r.id)).map((r) => r.id);
    const { error } = await db.from("leads").update({ status }).in("id", ids);
    if (error) return showToast(`The stage could not be changed: ${error.message}`);
    showToast(`Moved ${ids.length} ${ids.length === 1 ? "lead" : "leads"} to ${stageOf(status).label}.`);
    sel.clear();
    await load();
  };

  const [now] = useState(() => Date.now());
  const since = (days: number) => now - days * 86400000;
  const newWeek = live.filter((r) => new Date(r.created_at).getTime() > since(7)).length;
  const decided = live.filter((r) => ["won", "lost"].includes(r.status) && new Date(r.won_at || r.lost_at || r.updated_at).getTime() > since(90));
  const won = decided.filter((r) => r.status === "won");
  const waiting = live.filter((r) => r.status === "new");
  const oldestNew = waiting.length ? waiting[waiting.length - 1] : null;

  if (needsSql)
    return (
      <section className="ds-page">
        <PageHead title="Leads" />
        <p className="sales-warn">
          Leads need a database update. Run {LEADS_SQL} in the Supabase SQL editor, then refresh this page.
        </p>
      </section>
    );

  return (
    <section className="ds-page sales-page ld-page">
      <PageHead
        title="Leads"
        subtitle="Quote requests from your website or Facebook, and people to call back. They move to Won or Lost on their own when they answer your estimate."
        actions={
          <>
            <button className="ds-btn" onClick={() => setSharing(true)}>
              <Icon name="megaphone" size={16} />
              Quote form
            </button>
            <button className="ds-btn ds-btn-primary" onClick={() => setOpen({})}>
              <Icon name="plus" size={16} />
              Add lead
            </button>
          </>
        }
      />
      <div className="ds-stats">
        <Stat
          label="New, not contacted"
          value={waiting.length}
          sub={oldestNew ? `Oldest came in ${ago(oldestNew.created_at)}` : "All caught up"}
          tone={waiting.length ? "warn" : "ok"}
          onClick={() => setFilter("new")}
        />
        <Stat label="Came in this week" value={newWeek} sub="Form and added by you" />
        <Stat label="Won (90 days)" value={won.length} sub={`${decided.length - won.length} lost`} onClick={() => setFilter("won")} />
        <Stat label="Win rate (90 days)" value={decided.length ? `${Math.round((won.length / decided.length) * 100)}%` : "—"} sub={`${won.length} of ${decided.length} decided`} tone="brand" />
      </div>

      <nav className="ld-pipeline" aria-label="Lead stages">
        {STAGES.map((s) => (
          <button key={s.key} className={`ld-stage is-${s.key}`} aria-pressed={filter === s.key} onClick={() => setFilter(filter === s.key ? "open" : s.key)}>
            <b>{counts[s.key] || 0}</b>
            <span>{s.label}</span>
            <small>{s.hint}</small>
          </button>
        ))}
      </nav>

      <section className="ds-card ds-card-flush">
        <div className="ds-toolbar">
          <input className="ds-search" aria-label="Search leads" placeholder="Search name, phone, address or service" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="ds-seg" role="group" aria-label="Filter leads">
            {[
              ["open", "Open"],
              ["all", "All"],
            ].map(([k, label]) => (
              <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {label}
              </button>
            ))}
            {!["open", "all"].includes(filter) && <button aria-pressed>{stageOf(filter).label}</button>}
          </div>
          <span className="ds-card-meta">{shown.length} shown</span>
        </div>
        <div className="ds-toolbar lt-toolbar-2">
          <FilterSelect label="Filter by source" any="Any source" value={sourceFilter} onChange={setSourceFilter} options={sourceOptions} />
          <FilterSelect label="Filter by service" any="Any service" value={serviceFilter} onChange={setServiceFilter} options={serviceOptions} />
          <SortSelect
            sort={sort}
            setSort={setSort}
            options={[
              ["created", "oldest first", "asc"],
              ["name", "name A–Z", "asc"],
              ["stage", "stage", "asc"],
            ]}
          />
          <span className="lt-spacer" />
          <ArchivedToggle on={showArchived} set={setShowArchived} count={archivedCount} />
          <SavedViews list="leads" organizationId={organizationId} current={viewState} onApply={applyView} />
          <ExportButton
            onClick={() => {
              downloadCsv("leads", csvColumns, shown);
              showToast(`Exported ${shown.length} ${shown.length === 1 ? "lead" : "leads"}.`);
            }}
          />
        </div>
        <RecordBulkBar sel={sel} rows={shown} table="leads" noun={["lead", "leads"]} csvName="leads" csvColumns={csvColumns} showingArchived={showArchived} showToast={showToast} reload={load}>
          {!showArchived && (
            <>
              <button type="button" className="ds-btn ds-btn-sm" onClick={() => void bulkStage("contacted")}>
                Mark contacted
              </button>
              <button type="button" className="ds-btn ds-btn-sm" onClick={() => void bulkStage("lost")}>
                Mark lost
              </button>
            </>
          )}
        </RecordBulkBar>
        {loading ? (
          <Empty>Loading leads…</Empty>
        ) : shown.length ? (
          <div className="ds-table-wrap">
            <table className="ds-table sales-table">
              <thead>
                <tr>
                  <SortTh k="name" sort={sort} setSort={setSort} lead={<AllCheck sel={sel} />}>
                    Lead
                  </SortTh>
                  <SortTh k="wants" sort={sort} setSort={setSort}>
                    Wants
                  </SortTh>
                  <SortTh k="source" sort={sort} setSort={setSort}>
                    Source
                  </SortTh>
                  <SortTh k="stage" sort={sort} setSort={setSort} className="ds-num">
                    Stage
                  </SortTh>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const s = stageOf(r.status);
                  return (
                    <tr key={r.id} className={`ds-clickable${r.status === "new" ? " ld-unseen" : ""}${sel.has(r.id) ? " is-picked" : ""}${isArchived(r) ? " is-archived" : ""}`} onClick={() => setOpen(r)}>
                      <td>
                        <RowCheck sel={sel} id={r.id} label={leadName(r)} />
                        <b>{leadName(r)}</b>
                        {isArchived(r) && <span className="lt-archived-pill">Archived</span>}
                        <span className="ds-cell-sub">{[r.phone, leadPlace(r)].filter(Boolean).join(" · ") || r.email}</span>
                      </td>
                      <td>
                        {(r.services || []).length ? (r.services || []).join(", ") : <span className="ds-cell-sub">Not said</span>}
                        {r.message && <span className="ds-cell-sub ld-clip">“{r.message}”</span>}
                      </td>
                      <td>
                        {r.lead_source || (r.origin === "form" ? "Quote form" : "Added by you")}
                        <span className="ds-cell-sub">{ago(r.created_at)}</span>
                      </td>
                      <td className="ds-num">
                        <StatusPill label={s.label} tone={s.tone} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>
            <b>{showArchived ? "No archived leads." : rows.length ? "No leads here." : "No leads yet"}</b>
            <br />
            {rows.length ? (
              "Try another stage or search."
            ) : (
              <>
                Share your quote form on your website and Facebook page, and requests land here.{" "}
                <button className="ds-link" onClick={() => setSharing(true)}>
                  Get the link
                </button>
              </>
            )}
          </Empty>
        )}
      </section>

      {open && (
        <LeadDrawer
          key={open.id || "new"}
          lead={open.id ? open : null}
          organizationId={organizationId}
          features={features}
          customers={customers}
          reloadCustomers={reloadCustomers}
          showToast={showToast}
          navigate={navigate}
          onClose={() => setOpen(null)}
          reload={load}
          onSaved={async (id: string | null) => {
            const list = await load();
            setOpen(id ? list.find((x: any) => x.id === id) || null : null);
          }}
        />
      )}
      {sharing && <QuoteFormShare organizationId={organizationId} slug={portalSlug} companyName={companyName} showToast={showToast} onClose={() => setSharing(false)} />}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* One lead                                                            */
/* ------------------------------------------------------------------ */

const formFrom = (l: any) => ({
  first_name: l?.first_name || "",
  last_name: l?.last_name || "",
  email: l?.email || "",
  phone: l?.phone || "",
  address: l?.address_line1 || "",
  city: l?.city || "",
  state: l?.state || "",
  zip: l?.postal_code || "",
  square_feet: l?.square_feet ? Number(l.square_feet).toLocaleString("en-US") : "",
  services: (l?.services || []) as string[],
  message: l?.message || "",
  lead_source: l?.lead_source || "",
  notes: l?.notes || "",
});

function LeadDrawer({ lead, organizationId, features, customers, reloadCustomers, showToast, navigate, onClose, onSaved, reload }: any) {
  const [form, setForm] = useState(() => formFrom(lead));
  useEffect(() => {
    if (lead?.id) rememberRecent({ kind: "lead", id: lead.id, title: leadName(lead), sub: ["Lead", lead.phone || lead.email].filter(Boolean).join(" · ") });
  }, [lead?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [startForm, setStartForm] = useState(() => JSON.stringify(formFrom(lead)));
  const [busy, setBusy] = useState(""),
    [lostAsk, setLostAsk] = useState(false),
    [lostReason, setLostReason] = useState(lead?.lost_reason || ""),
    [serviceText, setServiceText] = useState("");
  const { sources } = useLeadSources(organizationId);
  const catalog = useCatalog(organizationId);
  const dirty = JSON.stringify(form) !== startForm;
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));
  const linked = lead?.member_id ? customers.find((c: any) => c.id === lead.member_id) : null;
  const match = !lead?.member_id ? findExistingPerson(customers, form) : null;
  const can = (route: string) => screenAvailable(route, features);
  const serviceChoices = useMemo(() => {
    const names = (catalog || []).map((c: any) => String(c.name || "").trim()).filter(Boolean);
    return [...new Set([...names, ...form.services])];
  }, [catalog, form.services]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && !dirty && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, dirty, onClose]);

  const row = () => ({
    first_name: form.first_name.trim(),
    last_name: form.last_name.trim(),
    email: form.email.trim().toLowerCase() || null,
    phone: form.phone.trim() || null,
    address_line1: form.address.trim() || null,
    city: form.city.trim() || null,
    state: form.state.trim() || null,
    postal_code: form.zip.trim() || null,
    square_feet: parseSquareFeet(form.square_feet),
    services: form.services,
    message: form.message.trim() || null,
    lead_source: form.lead_source || null,
    notes: form.notes.trim() || null,
  });
  const check = () => {
    if (!form.first_name.trim() && !form.last_name.trim()) return "Enter the person's name.";
    if (form.email.trim() && !/^\S+@\S+\.\S+$/.test(form.email.trim())) return "That email doesn't look right.";
    if (!form.email.trim() && !form.phone.trim()) return "Enter a phone number or email so you can reach them.";
    return "";
  };
  const save = async (quiet = false) => {
    const problem = check();
    if (problem) {
      showToast(problem);
      return null;
    }
    setBusy("save");
    const { data, error } = lead
      ? await db.from("leads").update(row()).eq("id", lead.id).select("id").single()
      : await db.from("leads").insert({ ...row(), organization_id: organizationId, origin: "manual" }).select("id").single();
    setBusy("");
    if (error || !data) {
      showToast(missingLeads(error?.message) ? `Leads need a database update: run ${LEADS_SQL}.` : `The lead could not be saved: ${error?.message || "unknown error"}`);
      return null;
    }
    setStartForm(JSON.stringify(form));
    if (!quiet) {
      showToast(lead ? "Lead saved." : "Lead added.");
      await onSaved(String(data.id));
    }
    return String(data.id);
  };
  const setStage = async (status: string, reason?: string) => {
    if (!lead) return;
    if (status === "lost" && reason === undefined) return setLostAsk(true);
    setBusy(status);
    const { error } = await db
      .from("leads")
      .update({ status, ...(status === "lost" ? { lost_reason: reason?.trim() || null } : {}) })
      .eq("id", lead.id);
    setBusy("");
    setLostAsk(false);
    if (error) return showToast(`The stage could not be changed: ${error.message}`);
    showToast(`Moved to ${stageOf(status).label}.`);
    onSaved(lead.id);
  };

  // Lead -> customer (one-time) or member (plan). Reuses someone already on
  // file with the same email, phone or name and address.
  const convert = async (kind: "one_time" | "member", then: "estimate" | "open") => {
    if (!form.first_name.trim() || !form.last_name.trim()) return showToast("Enter their first and last name first.");
    const email = form.email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) return showToast("Add their email first. Estimates and agreements are sent by email.");
    if (!form.address.trim() || !form.city.trim()) return showToast("Add the service address first.");
    const leadId = dirty || !lead ? await save(true) : lead.id;
    if (!leadId) return;
    setBusy("convert");
    let memberId = match?.id ? String(match.id) : "";
    if (!memberId) {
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
        setBusy("");
        return showToast(`They could not be added: ${error?.message || "unknown error"}`);
      }
      memberId = String(data);
      const fresh = !customers.some((c: any) => c.id === memberId);
      if (fresh && kind === "one_time") await markOneTimeCustomer(memberId);
      if (fresh) {
        const size = parseSquareFeet(form.square_feet);
        if (size) {
          const { data: p } = await db.from("properties").select("id").eq("member_id", memberId).limit(1).maybeSingle();
          if (p?.id) await saveSquareFeet(p.id, size);
        }
        const asked = [form.services.length ? `Asked for: ${form.services.join(", ")}.` : "", form.message.trim() ? `Their note: "${form.message.trim()}"` : ""].filter(Boolean).join("\n");
        await saveNewCustomerExtras(organizationId, memberId, {
          ...emptyNewExtras(),
          lead_source: form.lead_source || (lead?.origin === "form" ? "Website" : ""),
          note: asked ? `From their quote request${lead?.created_at ? ` (${shortDate(lead.created_at)})` : ""}.\n${asked}` : "",
        });
      }
    }
    const { error: linkError } = await db.rpc("care_admin_lead_customer", { p_lead_id: leadId, p_member_id: memberId });
    setBusy("");
    if (linkError) showToast(`Added, but the lead couldn't be linked: ${linkError.message}`);
    await reloadCustomers();
    const person = match ? `${personName(match)} was already on file, so the lead was linked to them.` : kind === "one_time" ? "Customer added." : "Member added.";
    if (then === "estimate") {
      showToast(`${person} Write their estimate.`);
      sessionStorage.setItem("rewash:new-estimate-member", memberId);
      return navigate("Estimates");
    }
    showToast(person);
    const isCustomer = match ? match.customer_type === "one_time" : kind === "one_time";
    openRecord(navigate, isCustomer ? { section: "Customers", memberId } : { section: "Members", memberId });
  };
  const remove = async () => {
    if (!lead || !window.confirm(`Delete the lead for ${leadName(lead)}? This can't be undone.`)) return;
    setBusy("delete");
    const { error } = await db.from("leads").delete().eq("id", lead.id);
    setBusy("");
    if (error) return showToast(`The lead could not be deleted: ${error.message}`);
    showToast("Lead deleted.");
    onSaved(null);
  };
  const toggleService = (name: string) => set("services", form.services.includes(name) ? form.services.filter((s) => s !== name) : [...form.services, name]);
  const addService = () => {
    const name = serviceText.trim();
    if (name && !form.services.includes(name)) set("services", [...form.services, name]);
    setServiceText("");
  };
  const digits = String(form.phone || "").replace(/[^\d+]/g, "");
  const stage = stageOf(lead?.status || "new");

  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close lead" onClick={() => !busy && !dirty && onClose()} />
      <aside className="ds-drawer sales-drawer ld-drawer" role="dialog" aria-modal="true" aria-labelledby="lead-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" aria-label="Close lead" onClick={() => !busy && onClose()}>
          <DrawerBack close={() => !busy && onClose()} />
        </button>
        <div className="ds-drawer-body">
          <div className="ds-drawer-head">
            {lead ? <StatusPill label={stage.label} tone={stage.tone} /> : <StatusPill label="New lead" tone="warn" />}
            <h2 id="lead-title">{lead ? leadName(lead) : "Add a lead"}</h2>
            <p>
              {lead
                ? `${lead.origin === "form" ? "Sent your quote form" : "Added"} ${ago(lead.created_at)}${lead.lead_source ? ` · Source: ${lead.lead_source}` : ""}`
                : "Someone who called or messaged about a quote. Write their estimate when you're ready."}
            </p>
          </div>

          {lead && (
            <>
              <div className="ld-contact">
                {form.phone && (
                  <a className="ds-btn ds-btn-sm" href={`tel:${digits}`}>
                    Call
                  </a>
                )}
                {form.phone && (
                  <a className="ds-btn ds-btn-sm" href={`sms:${digits}`}>
                    Text
                  </a>
                )}
                {form.email && (
                  <a className="ds-btn ds-btn-sm" href={`mailto:${form.email}`}>
                    Email
                  </a>
                )}
                {lead.sms_consent && <StatusPill label="Said yes to texts" tone="ok" />}
              </div>

              <h3 className="sales-section">Stage</h3>
              <div className="ld-stage-pick" role="group" aria-label="Stage">
                {STAGES.map((s) => (
                  <button key={s.key} className={`is-${s.key}`} aria-pressed={lead.status === s.key} disabled={Boolean(busy)} onClick={() => lead.status !== s.key && setStage(s.key)}>
                    {s.label}
                  </button>
                ))}
              </div>
              {lostAsk && (
                <div className="ld-lost">
                  <label className="ds-field">
                    Why was it lost? (optional)
                    <input placeholder="e.g. Went with someone cheaper" value={lostReason} onChange={(e) => setLostReason(e.target.value)} />
                  </label>
                  <div className="ds-form-actions">
                    <button className="ds-btn ds-btn-ghost" onClick={() => setLostAsk(false)}>
                      Cancel
                    </button>
                    <button className="ds-btn ds-btn-danger" disabled={busy === "lost"} onClick={() => setStage("lost", lostReason)}>
                      Mark lost
                    </button>
                  </div>
                </div>
              )}
              {lead.status === "lost" && lead.lost_reason && !lostAsk && <p className="ds-note">Lost: {lead.lost_reason}</p>}
              <p className="ds-note ld-auto">Writing an estimate moves it to Quoted. When they approve it, it moves to Won; if they decline, to Lost.</p>
            </>
          )}

          {lead?.archived_at && (
            <div className="lt-archived-banner" role="status">
              <Icon name="archive" size={18} />
              <span>
                <b>Archived.</b> Hidden from Leads and search.
              </span>
              <ArchiveRecordButton table="leads" row={lead} label={`the lead for ${leadName(lead)}`} showToast={showToast} reload={async () => { const list = await reload(); return list; }} className="ds-btn ds-btn-sm" />
            </div>
          )}
          {lead?.id && <TasksCard organizationId={organizationId} leadId={lead.id} showToast={showToast} navigate={navigate} />}
          <h3 className="sales-section">Next step</h3>
          {linked ? (
            <div className="ld-next">
              <p>
                Linked to <b>{personName(linked)}</b> ({linked.customer_type === "one_time" ? "customer" : "member"}).
              </p>
              <div className="sales-actions">
                {lead?.estimate_id && can("Estimates") && (
                  <button className="ds-btn ds-btn-primary" onClick={() => openRecord(navigate, { section: "Estimates", recordId: lead.estimate_id })}>
                    <Icon name="clipboard" size={16} />
                    Open estimate
                  </button>
                )}
                {can("Estimates") && (
                  <button
                    className={`ds-btn${lead?.estimate_id ? "" : " ds-btn-primary"}`}
                    onClick={() => {
                      sessionStorage.setItem("rewash:new-estimate-member", linked.id);
                      navigate("Estimates");
                    }}
                  >
                    <Icon name="plus" size={16} />
                    {lead?.estimate_id ? "Another estimate" : "Write estimate"}
                  </button>
                )}
                <button
                  className="ds-btn"
                  onClick={() =>
                    openRecord(navigate, linked.customer_type === "one_time" ? { section: "Customers", memberId: linked.id } : { section: "Members", memberId: linked.id })
                  }
                >
                  <Icon name="user" size={16} />
                  Open {linked.customer_type === "one_time" ? "customer" : "member"}
                </button>
              </div>
            </div>
          ) : (
            <div className="ld-next">
              {match && (
                <p className="ld-match">
                  <Icon name="alert" size={16} />
                  <span>
                    <b>{personName(match)}</b> is already a {match.customer_type === "one_time" ? "customer" : "member"} with the same{" "}
                    {match.email?.toLowerCase() === form.email.trim().toLowerCase() ? "email" : "details"}. The buttons below use them instead of adding a copy.
                  </span>
                </p>
              )}
              <div className="sales-actions">
                {can("Estimates") && (
                  <button className="ds-btn ds-btn-primary" disabled={Boolean(busy)} onClick={() => convert("one_time", "estimate")}>
                    <Icon name="clipboard" size={16} />
                    {busy === "convert" ? "Adding…" : "Write estimate"}
                  </button>
                )}
                {can("Customers") && (
                  <button className="ds-btn" disabled={Boolean(busy)} onClick={() => convert("one_time", "open")}>
                    <Icon name="user" size={16} />
                    Add as customer
                  </button>
                )}
                {features.plans && can("Members") && (
                  <button className={`ds-btn${can("Estimates") ? "" : " ds-btn-primary"}`} disabled={Boolean(busy)} onClick={() => convert("member", "open")}>
                    <Icon name="members" size={16} />
                    Add as plan member
                  </button>
                )}
              </div>
              <p className="ds-note">
                {can("Estimates") ? "Write estimate adds them as a customer and opens a new estimate for them." : "Adds them to Members so you can send their plan agreement."}
              </p>
            </div>
          )}

          <h3 className="sales-section">What they asked for</h3>
          <div className="ld-services" role="group" aria-label="Services">
            {serviceChoices.map((name) => (
              <button key={name} type="button" className="ld-chip" aria-pressed={form.services.includes(name)} onClick={() => toggleService(name)}>
                {form.services.includes(name) && <Icon name="check" size={13} />}
                {name}
              </button>
            ))}
            <span className="ld-add-service">
              <input placeholder="Other service" value={serviceText} onChange={(e) => setServiceText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addService())} />
              <button type="button" className="ds-btn ds-btn-sm" onClick={addService} disabled={!serviceText.trim()}>
                Add
              </button>
            </span>
          </div>
          <label className="ds-field ld-wide">
            Their message
            <textarea rows={3} value={form.message} onChange={(e) => set("message", e.target.value)} />
          </label>

          <h3 className="sales-section">Contact and property</h3>
          <div className="ds-form-grid">
            <label className="ds-field">First name<input value={form.first_name} onChange={(e) => set("first_name", e.target.value)} /></label>
            <label className="ds-field">Last name<input value={form.last_name} onChange={(e) => set("last_name", e.target.value)} /></label>
            <label className="ds-field">Mobile phone<input type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} /></label>
            <label className="ds-field">Email<input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} /></label>
            <label className="ds-field wide">
              Service address
              <AddressInput value={form.address} onChange={(text) => set("address", text)} onPick={(a) => setForm((f) => ({ ...f, address: a.line1, city: a.city || f.city, state: a.state || f.state, zip: a.zip || f.zip }))} />
            </label>
            <label className="ds-field">City<input value={form.city} onChange={(e) => set("city", e.target.value)} /></label>
            <div className="sales-two">
              <label className="ds-field">State<input value={form.state} onChange={(e) => set("state", e.target.value)} /></label>
              <label className="ds-field">ZIP<input inputMode="numeric" value={form.zip} onChange={(e) => set("zip", e.target.value)} /></label>
            </div>
            <label className="ds-field">
              Home size (sq ft)
              <input inputMode="numeric" placeholder="e.g. 2,350" value={form.square_feet} onChange={(e) => set("square_feet", e.target.value)} />
            </label>
            <label className="ds-field">
              Lead source
              <select value={form.lead_source} onChange={(e) => set("lead_source", e.target.value)}>
                <option value="">Not set</option>
                {(form.lead_source && !sources.includes(form.lead_source) ? [...sources, form.lead_source] : sources).map((s: string) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="ds-field wide">
              Your notes (only your team sees these)
              <textarea rows={3} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
            </label>
          </div>
          <div className="ds-form-actions ds-sticky-actions">
            <button className="ds-btn ds-btn-primary" disabled={Boolean(busy) || (lead && !dirty)} onClick={() => save()}>
              {busy === "save" ? "Saving…" : lead ? "Save changes" : "Add lead"}
            </button>
            {lead && !lead.archived_at && (
              <ArchiveRecordButton table="leads" row={lead} label={`the lead for ${leadName(lead)}`} showToast={showToast} reload={reload} onArchived={onClose} />
            )}
            {lead && (
              <button className="ds-btn ds-btn-ghost ds-tone-bad" disabled={Boolean(busy)} onClick={remove}>
                Delete
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Share the quote form                                                */
/* ------------------------------------------------------------------ */

function QuoteFormShare({ organizationId, slug, companyName, showToast, onClose }: any) {
  const [enabled, setEnabled] = useState(true),
    [intro, setIntro] = useState(""),
    [savedIntro, setSavedIntro] = useState(""),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    db.from("organization_sales_settings")
      .select("quote_form_enabled,quote_form_intro")
      .eq("organization_id", organizationId)
      .maybeSingle()
      .then(({ data }) => {
        if (!live) return;
        setEnabled(data?.quote_form_enabled !== false);
        setIntro(data?.quote_form_intro || "");
        setSavedIntro(data?.quote_form_intro || "");
        setReady(true);
      });
    return () => {
      live = false;
    };
  }, [organizationId]);
  const saveSettings = async (changes: Record<string, unknown>) => {
    setBusy(true);
    const { error } = await db
      .from("organization_sales_settings")
      .upsert({ organization_id: organizationId, ...changes, updated_at: new Date().toISOString() }, { onConflict: "organization_id" });
    setBusy(false);
    if (error) {
      showToast(missingLeads(error.message) ? `The quote form needs a database update: run ${LEADS_SQL}.` : `Not saved: ${error.message}`);
      return false;
    }
    return true;
  };
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${what} copied.`);
    } catch {
      window.prompt(`Copy the ${what.toLowerCase()}:`, text);
    }
  };
  const link = quoteFormUrl(slug);
  const embed = `<iframe src="${quoteFormUrl(slug, "Website")}" title="Request a quote from ${companyName.replace(/"/g, "")}" style="width:100%;max-width:640px;height:1150px;border:0"></iframe>`;
  const links: [string, string, string][] = [
    ["Website button", "Website", "Link a “Get a free quote” button on your website to this."],
    ["Facebook", "Facebook", "Use it for your page’s action button or in posts and ads."],
    ["Google Business Profile", "Google", "Paste it as your quote or booking link on Google."],
  ];
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={onClose} />
      <section className="ds-modal ds-modal-wide ld-share" role="dialog" aria-modal="true" aria-labelledby="ld-share-title">
        <div className="ds-modal-head">
          <h2 id="ld-share-title">Your quote request form</h2>
          <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <p>
          Customers fill this in from your website, Facebook or Google. Each one shows up here as a new lead, and you get an alert. Every link below
          is the same form; it just records where the lead came from.
        </p>
        <label className="ds-check ld-toggle">
          <input
            type="checkbox"
            checked={enabled}
            disabled={!ready || busy}
            onChange={async (e) => {
              const on = e.target.checked;
              setEnabled(on);
              if (await saveSettings({ quote_form_enabled: on })) showToast(on ? "Quote form turned on." : "Quote form turned off. The link now says you aren't taking requests online.");
              else setEnabled(!on);
            }}
          />
          Take quote requests online
        </label>

        <div className="ld-link-row">
          <code>{link}</code>
          <button className="ds-btn ds-btn-sm ds-btn-primary" onClick={() => copy(link, "Link")}>
            Copy link
          </button>
          <a className="ds-btn ds-btn-sm" href={link} target="_blank" rel="noreferrer">
            Open form
          </a>
        </div>

        <h3 className="sales-section">Links that track the source</h3>
        <ul className="ld-links">
          {links.map(([label, source, hint]) => (
            <li key={source}>
              <span>
                <b>{label}</b>
                <small>{hint}</small>
              </span>
              <button className="ds-btn ds-btn-sm" onClick={() => copy(quoteFormUrl(slug, source), `${label} link`)}>
                Copy
              </button>
            </li>
          ))}
        </ul>

        <h3 className="sales-section">Put the form right on your website</h3>
        <p className="ds-note">Paste this code into your website builder (Wix, Squarespace, WordPress: use an “Embed” or “HTML” block).</p>
        <div className="ld-link-row ld-embed">
          <code>{embed}</code>
          <button className="ds-btn ds-btn-sm" onClick={() => copy(embed, "Embed code")}>
            Copy code
          </button>
        </div>

        <h3 className="sales-section">Line at the top of the form</h3>
        <label className="ds-field">
          <span className="ld-sr">Line at the top of the form</span>
          <textarea
            rows={2}
            maxLength={300}
            placeholder={`Tell us about your property and ${companyName} will send you a free quote, usually within one business day.`}
            value={intro}
            onChange={(e) => setIntro(e.target.value)}
          />
        </label>
        <div className="ds-form-actions">
          <button
            className="ds-btn ds-btn-primary"
            disabled={busy || intro === savedIntro}
            onClick={async () => {
              if (await saveSettings({ quote_form_intro: intro.trim() || null })) {
                setSavedIntro(intro);
                showToast("Saved.");
              }
            }}
          >
            Save line
          </button>
        </div>
      </section>
    </div>
  );
}
