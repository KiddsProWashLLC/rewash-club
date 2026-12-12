"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Customers: people with one-time work only (estimates, jobs, invoices). They
// are not plan members, so they get no portal invite and don't count as
// members. Signing a service plan moves them to Members (database trigger).
import { fetchAll } from "./fetch-all";
import AddressInput from "./address-input";
import { useEffect, useMemo, useState } from "react";
import DrawerBack from "./drawer-back";
import CustomerImport from "./customer-import";
import { supabase as db } from "./supabase";
import { openRecord, useOpenTarget } from "./admin-links";
import { Icon } from "./theme/icons";
import {
  CustomerDetailsCard,
  CustomerNotesCard,
  NewCustomerExtrasFields,
  PinnedNotes,
  ServiceAddressesCard,
  TagChips,
  emptyNewExtras,
  primaryFirst,
  profileSearchText,
  saveNewCustomerExtras,
  useProfilesMap,
  type NewCustomerExtras,
} from "./customer-profile";
import { Empty, PageHead, Stat, StatusPill } from "./theme/ui";
import { balanceCents, estimateShownStatus, invoiceShownStatus } from "../supabase/functions/_shared/sales-math.mjs";
import { findExistingPerson, markOneTimeCustomer, money, parseSquareFeet, personName, saveSquareFeet, shortDate, todayKey } from "./sales-shared";
import { easternDay } from "./member-engage-math";
import "./sales.css";
import { AllCheck, ArchivedToggle, ExportButton, FilterSelect, RowCheck, SavedViews, SortSelect, SortTh, distinct, downloadCsv, isArchived, sortRows, useSelection, type SortState } from "./list-tools";
import { MergeDialog, PeopleBulkBar, peopleCsv } from "./people-tools";
import { archiveWithUndo, restore } from "./archive";
import { rememberRecent } from "./recent-records";
import { ActivityTimeline } from "./activity-timeline";
import { CustomerFilesCard } from "./customer-files";
import { TasksCard } from "./tasks";
import { prettyPhone } from "./record-layout";

type Props = { organizationId: string; showToast: (s: string) => void; navigate: (section: string) => void };

const NEEDS_SQL =
  "Customers need the home-size database update. Run supabase/migrations/20261217100000_plan_size_pricing.sql in Supabase, then refresh. Until then one-time customers also show in Members.";

const sqft = (n: unknown) => (Number(n) > 0 ? `${Number(n).toLocaleString("en-US")} sq ft` : "");

export default function CustomersAdmin({ organizationId, showToast, navigate }: Props) {
  const [rows, setRows] = useState<any[]>([]),
    [loading, setLoading] = useState(true),
    [needsSql, setNeedsSql] = useState(false),
    [search, setSearch] = useState(""),
    [editing, setEditing] = useState<any>(null),
    [adding, setAdding] = useState(false),
    [importing, setImporting] = useState(false),
    [everyone, setEveryone] = useState<any[]>([]),
    [profilesKey, setProfilesKey] = useState(0),
    [tagFilter, setTagFilter] = useState(""),
    [sourceFilter, setSourceFilter] = useState(""),
    [cityFilter, setCityFilter] = useState(""),
    [owesOnly, setOwesOnly] = useState(false),
    [showArchived, setShowArchived] = useState(false),
    [sort, setSort] = useState<SortState>(null),
    [merging, setMerging] = useState<[any, any?] | null>(null);
  const profiles = useProfilesMap(organizationId, profilesKey);
  const load = async () => {
    setProfilesKey((k) => k + 1);
    // Members (with their home) first; estimates, jobs and invoices are
    // loaded on their own so a problem with one of them can't hide the page.
    const { data, error } = await fetchAll(() =>
      db
        .from("members")
        .select("*,properties(*)")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .order("id"),
    );
    if (error) {
      showToast(`Customers could not be loaded: ${error.message}`);
      setRows([]);
      setLoading(false);
      return [];
    }
    const list = primaryFirst(data || []);
    setEveryone(list);
    // The column only exists once the home-size update has been run.
    setNeedsSql(list.length > 0 && !("customer_type" in list[0]));
    const customers = list.filter((m: any) => m.customer_type === "one_time");
    const ids = customers.map((c: any) => c.id);
    const byMember = async (table: string, fields: string) => {
      if (!ids.length) return [] as any[];
      const { data: rows, error: e } = await db.from(table).select(`member_id,${fields}`).in("member_id", ids);
      if (e) console.warn(`${table} not loaded for Customers:`, e.message);
      return rows || [];
    };
    const [estimates, jobs, invoices] = await Promise.all([
      byMember("estimates", "id,number,title,status,valid_until,created_at"),
      byMember("jobs", "id,title,status,scheduled_start,completed_at,total"),
      byMember("invoices", "id,number,status,total,amount_paid,due_date"),
    ]);
    const withWork = customers.map((c: any) => ({
      ...c,
      estimates: estimates.filter((x: any) => x.member_id === c.id),
      jobs: jobs.filter((x: any) => x.member_id === c.id),
      invoices: invoices.filter((x: any) => x.member_id === c.id),
    }));
    setRows(withWork);
    setLoading(false);
    return withWork;
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // The top bar's "Add customer" button (one-time-only companies).
    if (sessionStorage.getItem("rewash:add-customer")) {
      sessionStorage.removeItem("rewash:add-customer");
      setAdding(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);
  useOpenTarget("Customers", !loading, (target) => {
    if (target.create) {
      setEditing(null);
      return setAdding(true);
    }
    const row = rows.find((x) => x.id === target.memberId);
    if (row) setEditing(row);
  });
  const today = todayKey();
  const owed = (c: any) => (c.invoices || []).filter((i: any) => ["sent", "viewed"].includes(i.status)).reduce((s: number, i: any) => s + balanceCents(i), 0);
  const latestEstimate = (c: any) => [...(c.estimates || [])].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  const archivedCount = rows.filter(isArchived).length;
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter(
      (c) =>
        isArchived(c) === showArchived &&
        (!tagFilter || (profiles.get(c.id)?.tags || []).includes(tagFilter)) &&
        (!sourceFilter || profiles.get(c.id)?.lead_source === sourceFilter) &&
        (!cityFilter || (c.properties || []).some((p: any) => String(p.city || "").trim() === cityFilter)) &&
        (!owesOnly || owed(c) > 0) &&
        (!q ||
          `${personName(c)} ${c.email} ${c.phone || ""} ${String(c.phone || "").replace(/\D/g, "")} ${(c.properties || []).map((p: any) => `${p.address_line1 || ""} ${p.city || ""}`).join(" ")} ${profileSearchText(profiles.get(c.id))}`
            .toLowerCase()
            .includes(q)),
    );
    return sortRows(list, sort, {
      name: (c) => `${c.last_name || ""} ${c.first_name || ""}`.trim().toLowerCase(),
      home: (c) => String(c.properties?.[0]?.address_line1 || "").toLowerCase() || null,
      estimate: (c) => latestEstimate(c)?.created_at || null,
      owed: (c) => owed(c),
      added: (c) => c.created_at,
    });
  }, [rows, search, profiles, tagFilter, sourceFilter, cityFilter, owesOnly, showArchived, sort]);
  const sel = useSelection(shown.map((c) => c.id));
  const tagOptions = useMemo(() => distinct(rows.flatMap((c) => profiles.get(c.id)?.tags || [])), [rows, profiles]);
  const sourceOptions = useMemo(() => distinct(rows.map((c) => profiles.get(c.id)?.lead_source)), [rows, profiles]);
  const cityOptions = useMemo(() => distinct(rows.flatMap((c) => (c.properties || []).map((p: any) => p.city))), [rows]);
  const viewState = { search, tagFilter, sourceFilter, cityFilter, owesOnly, showArchived, sort };
  const applyView = (v: any) => {
    setSearch(String(v.search || ""));
    setTagFilter(String(v.tagFilter || ""));
    setSourceFilter(String(v.sourceFilter || ""));
    setCityFilter(String(v.cityFilter || ""));
    setOwesOnly(Boolean(v.owesOnly));
    setShowArchived(Boolean(v.showArchived));
    setSort((v.sort as SortState) || null);
  };
  const csvColumns = peopleCsv(profiles, [
    ["Estimates", (c) => (c.estimates || []).length],
    ["Jobs", (c) => (c.jobs || []).length],
    ["Owed", (c) => (owed(c) / 100).toFixed(2)],
  ]);
  const openEstimates = rows.flatMap((c) => (c.estimates || []).filter((e: any) => ["sent", "viewed"].includes(estimateShownStatus(e, today))));
  const unpaid = rows.reduce((s, c) => s + owed(c), 0);
  const year = today.slice(0, 4);
  const jobsDone = rows.flatMap((c) => (c.jobs || []).filter((j: any) => j.status === "completed" && Boolean(j.completed_at || j.scheduled_start) && easternDay(j.completed_at || j.scheduled_start).startsWith(year)));
  const newEstimate = (memberId: string) => {
    sessionStorage.setItem("rewash:new-estimate-member", memberId);
    navigate("Estimates");
  };

  if (needsSql && !rows.length)
    return (
      <section className="ds-page">
        <PageHead title="Customers" />
        <p className="sales-warn">{NEEDS_SQL}</p>
      </section>
    );
  return (
    <section className="ds-page sales-page">
      <PageHead
        title="Customers"
        subtitle="One-time clients. They move to Members automatically when they sign a service plan."
        actions={
          <>
            <button className="ds-btn" onClick={() => setImporting(true)}>
              <Icon name="members" size={16} />
              Import
            </button>
            <button className="ds-btn ds-btn-primary" onClick={() => setAdding(true)}>
              <Icon name="plus" size={16} />
              Add customer
            </button>
          </>
        }
      />
      <div className="ds-stats">
        <Stat label="Customers" value={rows.length - archivedCount} sub="One-time clients" />
        <Stat label="Estimates waiting" value={openEstimates.length} sub="Sent, not answered yet" onClick={() => navigate("Estimates")} />
        <Stat label="Owed to you" value={money(unpaid / 100)} sub="Unpaid invoices" tone={unpaid ? "warn" : undefined} onClick={() => setOwesOnly(true)} />
        <Stat label={`Jobs done in ${year}`} value={jobsDone.length} sub="One-time jobs" onClick={() => navigate("Jobs")} />
      </div>
      <section className="ds-card ds-card-flush">
        <div className="ds-toolbar">
          <input className="ds-search" aria-label="Search customers" placeholder="Search name, email, phone, address, company or tag" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="ds-seg" role="group" aria-label="Show">
            <button type="button" aria-pressed={!owesOnly} onClick={() => setOwesOnly(false)}>
              All
            </button>
            <button type="button" aria-pressed={owesOnly} onClick={() => setOwesOnly(true)}>
              Owes money
            </button>
          </div>
          <span className="ds-card-meta">{shown.length} shown</span>
        </div>
        <div className="ds-toolbar lt-toolbar-2">
          <FilterSelect label="Filter by tag" any="Any tag" value={tagFilter} onChange={setTagFilter} options={tagOptions} />
          <FilterSelect label="Filter by lead source" any="Any lead source" value={sourceFilter} onChange={setSourceFilter} options={sourceOptions} />
          <FilterSelect label="Filter by city" any="Any city" value={cityFilter} onChange={setCityFilter} options={cityOptions} />
          <SortSelect
            sort={sort}
            setSort={setSort}
            options={[
              ["name", "name A–Z", "asc"],
              ["owed", "owed (most first)", "desc"],
              ["estimate", "latest estimate", "desc"],
            ]}
          />
          <span className="lt-spacer" />
          <ArchivedToggle on={showArchived} set={setShowArchived} count={archivedCount} />
          <SavedViews list="customers" organizationId={organizationId} current={viewState} onApply={applyView} />
          <ExportButton
            onClick={() => {
              downloadCsv("customers", csvColumns, shown);
              showToast(`Exported ${shown.length} ${shown.length === 1 ? "customer" : "customers"}.`);
            }}
          />
        </div>
        <PeopleBulkBar
          sel={sel}
          rows={shown}
          noun={["customer", "customers"]}
          organizationId={organizationId}
          profiles={profiles}
          showToast={showToast}
          reload={async () => {
            await load();
          }}
          csvName="customers"
          csvColumns={csvColumns}
          showingArchived={showArchived}
          onMerge={(a, b) => setMerging([a, b])}
        />
        {loading ? (
          <Empty>Loading customers…</Empty>
        ) : shown.length ? (
          <div className="ds-table-wrap">
            <table className="ds-table sales-table">
              <thead>
                <tr>
                  <SortTh k="name" sort={sort} setSort={setSort} lead={<AllCheck sel={sel} />}>
                    Customer
                  </SortTh>
                  <SortTh k="home" sort={sort} setSort={setSort}>
                    Home
                  </SortTh>
                  <SortTh k="estimate" sort={sort} setSort={setSort} firstDir="desc">
                    Latest estimate
                  </SortTh>
                  <SortTh k="owed" sort={sort} setSort={setSort} className="ds-num" firstDir="desc">
                    Owed
                  </SortTh>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => {
                  const home = c.properties?.[0];
                  const latest = latestEstimate(c);
                  const due = owed(c);
                  return (
                    <tr key={c.id} className={`ds-clickable${sel.has(c.id) ? " is-picked" : ""}${isArchived(c) ? " is-archived" : ""}`} onClick={() => setEditing(c)}>
                      <td>
                        <RowCheck sel={sel} id={c.id} label={personName(c)} />
                        <b>{personName(c)}</b>
                        {isArchived(c) && <span className="lt-archived-pill">Archived</span>}
                        <TagChips tags={profiles.get(c.id)?.tags} />
                        <span className="ds-cell-sub">{[profiles.get(c.id)?.company_name, c.email].filter(Boolean).join(" · ")}</span>
                      </td>
                      <td>
                        {[home?.address_line1, home?.city].filter(Boolean).join(", ") || "No address"}
                        {(c.properties?.length || 0) > 1 && <span className="ds-cell-sub">+{c.properties.length - 1} more {c.properties.length === 2 ? "address" : "addresses"}</span>}
                        <span className="ds-cell-sub">{sqft(home?.square_feet) || "Home size not saved"}</span>
                      </td>
                      <td>
                        {latest ? (
                          <>
                            #{latest.number} <StatusPill status={estimateShownStatus(latest, today)} />
                            <span className="ds-cell-sub">{latest.title}</span>
                          </>
                        ) : (
                          <span className="ds-cell-sub">None yet</span>
                        )}
                      </td>
                      <td className="ds-num">{due ? money(due / 100) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>
            {showArchived
              ? "No archived customers."
              : rows.length
              ? "No customer matches that search."
              : "No one-time customers yet. Customers you add from an estimate show up here."}
            {!rows.length && (
              <>
                {" "}
                <button className="ds-link" onClick={() => setImporting(true)}>
                  Import your customer list
                </button>{" "}
                from Jobber, Housecall Pro or a spreadsheet.
              </>
            )}
          </Empty>
        )}
      </section>
      {importing && (
        <CustomerImport
          organizationId={organizationId}
          everyone={everyone}
          showToast={showToast}
          onClose={() => setImporting(false)}
          onImported={() => void load()}
        />
      )}
      {merging && (
        <MergeDialog
          first={merging[0]}
          second={merging[1]}
          everyone={everyone}
          showToast={showToast}
          onClose={() => setMerging(null)}
          onMerged={async (keptId: string) => {
            sel.clear();
            const list = await load();
            setEditing((cur: any) => (cur ? list.find((x: any) => x.id === keptId) || null : cur));
            if (!list.some((x: any) => x.id === keptId)) openRecord(navigate, { section: "Members", memberId: keptId });
          }}
        />
      )}
      {(editing || adding) && (
        <CustomerDrawer
          onMerge={(c: any) => setMerging([c])}
          onArchived={async () => {
            setEditing(null);
            await load();
          }}
          key={editing?.id || "new"}
          customer={editing}
          organizationId={organizationId}
          showToast={showToast}
          navigate={navigate}
          newEstimate={newEstimate}
          everyone={everyone}
          openExisting={(person: any) => {
            setAdding(false);
            if (person.customer_type === "one_time") setEditing(rows.find((x) => x.id === person.id) || person);
            else openRecord(navigate, { section: "Members", memberId: person.id });
          }}
          onDeleted={async () => {
            setEditing(null);
            await load();
          }}
          onClose={() => {
            setEditing(null);
            setAdding(false);
          }}
          onRefresh={async () => {
            const list = await load();
            setEditing((cur: any) => (cur ? list.find((x: any) => x.id === cur.id) || cur : cur));
          }}
          onSaved={async (id: string) => {
            const list = await load();
            setAdding(false);
            setEditing(list.find((x: any) => x.id === id) || null);
          }}
        />
      )}
    </section>
  );
}

function CustomerDrawer({ customer, organizationId, showToast, navigate, newEstimate, everyone, openExisting, onDeleted, onClose, onSaved, onRefresh, onMerge, onArchived }: any) {
  const home = customer?.properties?.[0];
  const [pinKey, setPinKey] = useState(0),
    [panel, setPanel] = useState<"details" | "activity" | "tasks" | "files">("details");
  useEffect(() => {
    if (customer?.id) rememberRecent({ kind: "customer", id: customer.id, title: personName(customer), sub: ["Customer", customer.email || customer.phone].filter(Boolean).join(" · ") });
  }, [customer?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [form, setForm] = useState({
    first_name: customer?.first_name || "",
    last_name: customer?.last_name || "",
    email: customer?.email || "",
    phone: customer?.phone || "",
    address: home?.address_line1 || "",
    city: home?.city || "",
    state: home?.state || "",
    zip: home?.postal_code || "",
    square_feet: home?.square_feet ? Number(home.square_feet).toLocaleString("en-US") : "",
  });
  const [extras, setExtras] = useState<NewCustomerExtras>(emptyNewExtras);
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  // A stray tap outside the drawer shouldn't throw away typing.
  const [startForm, setStartForm] = useState(() => JSON.stringify(form));
  const dirty = JSON.stringify(form) !== startForm || (!customer && JSON.stringify(extras) !== JSON.stringify(emptyNewExtras()));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  const today = todayKey();
  const save = async () => {
    const email = form.email.trim().toLowerCase();
    if (!form.first_name.trim() || !form.last_name.trim()) return showToast("Enter the customer's first and last name.");
    if (!/^\S+@\S+\.\S+$/.test(email)) return showToast("Enter a valid email address.");
    if (!customer && (!form.address.trim() || !form.city.trim())) return showToast("Enter the service address.");
    const size = parseSquareFeet(form.square_feet);
    if (!customer) {
      const existing = findExistingPerson(everyone || [], form);
      if (existing) {
        const kind = existing.customer_type === "one_time" ? "customer" : "member";
        showToast(`${personName(existing)} is already a ${kind} with the same ${existing.email?.toLowerCase() === email ? "email" : "details"}. Opening them instead of adding a copy.`);
        return openExisting(existing);
      }
    }
    setBusy(true);
    if (!customer) {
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
        return showToast(
          error?.message?.toLowerCase().includes("unique")
            ? "Someone already uses that email. Search for them instead."
            : `The customer could not be added: ${error?.message || "unknown error"}`,
        );
      }
      // Never relabel someone who was already on file.
      if (!(everyone || []).some((m: any) => m.id === String(data))) await markOneTimeCustomer(String(data));
      if (size) {
        const { data: p } = await db.from("properties").select("id").eq("member_id", String(data)).limit(1).maybeSingle();
        if (p?.id) await saveSquareFeet(p.id, size);
      }
      const missed = await saveNewCustomerExtras(organizationId, String(data), extras);
      setBusy(false);
      showToast(missed ? `Customer added, but these weren't saved: ${missed}.` : "Customer added.");
      return onSaved(String(data));
    }
    const { error } = await db
      .from("members")
      .update({ first_name: form.first_name.trim(), last_name: form.last_name.trim(), email, phone: form.phone.trim() || null })
      .eq("id", customer.id);
    setBusy(false);
    if (error) return showToast(`Changes could not be saved: ${error.message}`);
    setStartForm(JSON.stringify(form));
    showToast("Customer saved.");
    onSaved(customer.id);
  };
  const remove = async () => {
    if (!customer) return;
    if ((customer.invoices || []).some((i: any) => i.status !== "void"))
      return showToast("This customer has invoices, so they can't be deleted. Archive them instead, or use Merge if this is a duplicate.");
    if (!window.confirm(`Delete ${personName(customer)}? Their estimates and jobs are deleted too. This can't be undone.`)) return;
    setBusy(true);
    const { data, error } = await db.from("members").delete().eq("id", customer.id).select("id");
    setBusy(false);
    if (error || !data?.length) return showToast(`The customer could not be deleted: ${error?.message || "you may not have permission"}`);
    showToast(`${personName(customer)} deleted.`);
    onDeleted();
  };
  const estimates = [...(customer?.estimates || [])].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const jobs = [...(customer?.jobs || [])].sort((a, b) => String(b.scheduled_start || "").localeCompare(String(a.scheduled_start || "")));
  const invoices = [...(customer?.invoices || [])].sort((a, b) => Number(b.number) - Number(a.number));
  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close customer" onClick={() => !busy && !dirty && onClose()} />
      <aside className="ds-drawer sales-drawer" role="dialog" aria-modal="true" aria-labelledby="customer-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" aria-label="Close customer" onClick={() => !busy && onClose()}>
          <DrawerBack close={() => !busy && onClose()} />
        </button>
        <div className="ds-drawer-body">
          <div className="ds-drawer-head">
            <StatusPill status="one_time" label="One-time customer" tone="info" />
            <h2 id="customer-title">{customer ? personName(customer) : "New customer"}</h2>
            <p>{customer ? `Customer since ${shortDate(customer.created_at)}.` : "For one-time work. They won't get a member portal invite."}</p>
          </div>
          {customer && (
            <div className="cu-contact-actions" aria-label="Contact">
              <a className={`ds-btn ds-btn-sm${customer.phone ? "" : " is-disabled"}`} href={customer.phone ? `tel:${String(customer.phone).replace(/[^\d+]/g, "")}` : undefined} aria-disabled={!customer.phone}>
                <Icon name="phone" size={15} /> Call
              </a>
              <a className={`ds-btn ds-btn-sm${customer.phone ? "" : " is-disabled"}`} href={customer.phone ? `sms:${String(customer.phone).replace(/[^\d+]/g, "")}` : undefined} aria-disabled={!customer.phone}>
                <Icon name="chat" size={15} /> Text
              </a>
              <a className={`ds-btn ds-btn-sm${customer.email ? "" : " is-disabled"}`} href={customer.email ? `mailto:${customer.email}` : undefined} aria-disabled={!customer.email}>
                <Icon name="mail" size={15} /> Email
              </a>
              {customer.phone && <span className="ds-note">{prettyPhone(customer.phone)}</span>}
            </div>
          )}
          {customer?.archived_at && (
            <div className="lt-archived-banner" role="status">
              <Icon name="archive" size={18} />
              <span>
                <b>Archived</b> on {shortDate(customer.archived_at)}. Hidden from Customers and search.
              </span>
              <button className="ds-btn ds-btn-sm" onClick={() => void restore({ table: "members", ids: [customer.id], label: personName(customer), showToast, after: () => onRefresh?.() })}>
                Restore
              </button>
            </div>
          )}
          {customer && (
            <div className="ds-seg cu-panels" role="tablist" aria-label="Customer sections">
              {(
                [
                  ["details", "Details"],
                  ["activity", "Activity"],
                  ["tasks", "Tasks"],
                  ["files", "Files"],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={panel === k} className={panel === k ? "active" : undefined} onClick={() => setPanel(k)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {customer && panel === "activity" && <ActivityTimeline organizationId={organizationId} memberId={customer.id} navigate={navigate} />}
          {customer && panel === "tasks" && <TasksCard organizationId={organizationId} memberId={customer.id} showToast={showToast} navigate={navigate} />}
          {customer && panel === "files" && <CustomerFilesCard organizationId={organizationId} memberId={customer.id} showToast={showToast} />}
          {(!customer || panel === "details") && (<>
          {customer && (
            <div className="ds-form-actions sales-customer-actions">
              <button className="ds-btn ds-btn-primary" onClick={() => newEstimate(customer.id)}>
                <Icon name="clipboard" size={16} />
                New estimate
              </button>
              <button
                className="ds-btn"
                onClick={() => {
                  // Skip the estimate: open a new job for them on Jobs.
                  sessionStorage.setItem("rewash:new-job-member", String(customer.id));
                  navigate("Jobs");
                }}
              >
                <Icon name="calendar" size={16} />
                Schedule job
              </button>
            </div>
          )}
          {customer && <PinnedNotes key={`pin-${customer.id}-${pinKey}`} memberId={customer.id} />}
          <h3 className="sales-section">{customer ? "Contact" : "Contact and service address"}</h3>
          <div className="ds-form-grid">
            <label className="ds-field">First name<input value={form.first_name} onChange={(e) => set("first_name", e.target.value)} /></label>
            <label className="ds-field">Last name<input value={form.last_name} onChange={(e) => set("last_name", e.target.value)} /></label>
            <label className="ds-field">Email<input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} /></label>
            <label className="ds-field">Mobile phone<input type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} /></label>
            {!customer && (<>
            <label className="ds-field wide">Service address<AddressInput value={form.address} onChange={(text) => set("address", text)} onPick={(a) => setForm((f) => ({ ...f, address: a.line1, city: a.city || f.city, state: a.state || f.state, zip: a.zip || f.zip }))} /></label>
            <label className="ds-field">City<input value={form.city} onChange={(e) => set("city", e.target.value)} /></label>
            <div className="sales-two">
              <label className="ds-field">State<input value={form.state} onChange={(e) => set("state", e.target.value)} /></label>
              <label className="ds-field">ZIP<input inputMode="numeric" value={form.zip} onChange={(e) => set("zip", e.target.value)} /></label>
            </div>
            <label className="ds-field">
              Home size (sq ft)
              <input inputMode="numeric" placeholder="e.g. 2,350" value={form.square_feet} onChange={(e) => set("square_feet", e.target.value)} />
              <small className="ds-note">Sets the service plan price on their estimates.</small>
            </label>
            </>)}
          </div>
          {!customer && <NewCustomerExtrasFields value={extras} onChange={setExtras} organizationId={organizationId} />}
          <div className="ds-form-actions ds-sticky-actions">
            <button className="ds-btn ds-btn-primary" disabled={busy} onClick={save}>
              {busy ? "Saving…" : customer ? "Save changes" : "Add customer"}
            </button>
            {customer && (
              <>
                <button className="ds-btn ds-btn-ghost" disabled={busy} onClick={() => onMerge?.(customer)}>
                  <Icon name="merge" size={15} /> Merge
                </button>
                {!customer.archived_at && (
                  <button
                    className="ds-btn ds-btn-ghost"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      const done = await archiveWithUndo({ table: "members", ids: [customer.id], label: personName(customer), showToast, after: () => onRefresh?.() });
                      setBusy(false);
                      if (done) onArchived?.();
                    }}
                  >
                    <Icon name="archive" size={15} /> Archive
                  </button>
                )}
                <button className="ds-btn ds-btn-ghost ds-tone-bad" disabled={busy} onClick={remove}>
                  Delete
                </button>
              </>
            )}
          </div>

          {customer && (
            <div className="cp-drawer-cards">
              <ServiceAddressesCard organizationId={organizationId} memberId={customer.id} showToast={showToast} onChanged={() => onRefresh?.()} />
              <CustomerDetailsCard organizationId={organizationId} memberId={customer.id} showToast={showToast} onSaved={() => onRefresh?.()} />
              <CustomerNotesCard organizationId={organizationId} memberId={customer.id} showToast={showToast} onChanged={() => setPinKey((k) => k + 1)} />
            </div>
          )}

          {customer && (
            <>
              <h3 className="sales-section">Estimates</h3>
              {estimates.length ? (
                <ul className="sales-related">
                  {estimates.map((e) => (
                    <li key={e.id}>
                      <button className="ds-link" onClick={() => openRecord(navigate, { section: "Estimates", recordId: e.id })}>
                        #{e.number} · {e.title}
                      </button>
                      <StatusPill status={estimateShownStatus(e, today)} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ds-note">No estimates yet.</p>
              )}
              <h3 className="sales-section">Jobs</h3>
              {jobs.length ? (
                <ul className="sales-related">
                  {jobs.map((j) => (
                    <li key={j.id}>
                      <button className="ds-link" onClick={() => openRecord(navigate, { section: "Jobs", recordId: j.id })}>
                        {j.title || "One-time job"}
                      </button>
                      <span className="ds-note">{j.scheduled_start ? shortDate(j.scheduled_start) : "No date yet"} · {money(j.total)}</span>
                      <StatusPill status={j.status} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ds-note">No jobs yet.</p>
              )}
              <h3 className="sales-section">Invoices</h3>
              {invoices.length ? (
                <ul className="sales-related">
                  {invoices.map((i) => (
                    <li key={i.id}>
                      <button className="ds-link" onClick={() => openRecord(navigate, { section: "Invoices", recordId: i.id })}>
                        Invoice #{i.number}
                      </button>
                      <span className="ds-note">{money(i.total)}</span>
                      <StatusPill status={invoiceShownStatus(i, today)} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ds-note">No invoices yet.</p>
              )}
            </>
          )}
          </>)}
        </div>
      </aside>
    </div>
  );
}
