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
import CustomerWorkspace from "./customer-workspace";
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
    [profilesKey, setProfilesKey] = useState(0);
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
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(
      (c) =>
        !q ||
        `${personName(c)} ${c.email} ${c.phone || ""} ${(c.properties || []).map((p: any) => `${p.address_line1 || ""} ${p.city || ""}`).join(" ")} ${profileSearchText(profiles.get(c.id))}`
          .toLowerCase()
          .includes(q),
    );
  }, [rows, search, profiles]);
  const owed = (c: any) => (c.invoices || []).filter((i: any) => ["sent", "viewed"].includes(i.status)).reduce((s: number, i: any) => s + balanceCents(i), 0);
  const openEstimates = rows.flatMap((c) => (c.estimates || []).filter((e: any) => ["sent", "viewed"].includes(estimateShownStatus(e, today))));
  const unpaid = rows.reduce((s, c) => s + owed(c), 0);
  const year = today.slice(0, 4);
  const jobsDone = rows.flatMap((c) => (c.jobs || []).filter((j: any) => j.status === "completed" && Boolean(j.completed_at || j.scheduled_start) && easternDay(j.completed_at || j.scheduled_start).startsWith(year)));
  const newEstimate = (memberId: string) => {
    sessionStorage.setItem("rewash:new-estimate-member", memberId);
    navigate("Estimates");
  };

  // An existing customer opens as their profile page; the drawer is only for adding.
  if (editing)
    return (
      <CustomerWorkspace
        key={editing.id}
        customer={editing}
        organizationId={organizationId}
        showToast={showToast}
        navigate={navigate}
        newEstimate={newEstimate}
        back={() => setEditing(null)}
        onRefresh={async () => {
          const list = await load();
          setEditing((cur: any) => (cur ? list.find((x: any) => x.id === cur.id) || cur : cur));
        }}
        onDeleted={async () => {
          setEditing(null);
          await load();
        }}
      />
    );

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
        <Stat label="Customers" value={rows.length} sub="One-time clients" />
        <Stat label="Estimates waiting" value={openEstimates.length} sub="Sent, not answered yet" onClick={() => navigate("Estimates")} />
        <Stat label="Owed to you" value={money(unpaid / 100)} sub="Unpaid invoices" tone={unpaid ? "warn" : undefined} onClick={() => navigate("Invoices")} />
        <Stat label={`Jobs done in ${year}`} value={jobsDone.length} sub="One-time jobs" onClick={() => navigate("Jobs")} />
      </div>
      <section className="ds-card ds-card-flush">
        <div className="ds-toolbar">
          <input className="ds-search" placeholder="Search name, email, phone, address, company or tag" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {loading ? (
          <Empty>Loading customers…</Empty>
        ) : shown.length ? (
          <div className="ds-table-wrap">
            <table className="ds-table sales-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Home</th>
                  <th>Latest estimate</th>
                  <th className="ds-num">Owed</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => {
                  const home = c.properties?.[0];
                  const latest = [...(c.estimates || [])].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
                  const due = owed(c);
                  return (
                    <tr key={c.id} className="ds-clickable" onClick={() => setEditing(c)}>
                      <td>
                        <b>{personName(c)}</b>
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
            {rows.length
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
      {adding && (
        <CustomerDrawer
          key="new"
          customer={null}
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

function CustomerDrawer({ customer, organizationId, showToast, navigate, newEstimate, everyone, openExisting, onDeleted, onClose, onSaved, onRefresh }: any) {
  const home = customer?.properties?.[0];
  const [pinKey, setPinKey] = useState(0);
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
      return showToast("This customer has invoices, so they can't be deleted. Void the invoices first if this is a duplicate.");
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
              <button className="ds-btn ds-btn-ghost ds-tone-bad" disabled={busy} onClick={remove}>
                Delete customer
              </button>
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
        </div>
      </aside>
    </div>
  );
}
