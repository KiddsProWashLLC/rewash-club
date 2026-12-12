"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// A customer's profile page (one-time customers), laid out like a member's:
// a header with Call / Text / Email / New estimate and a ⋯ menu, then
// sections (Overview, Estimates, Jobs, Invoices). Editing sits behind Edit
// instead of the page opening as a form. On a phone or the Duo the Overview
// lists the sections as rows you tap into.
//
// SalesWorkList and useSalesWork are shared with the member page, so a
// member's one-time estimates, jobs and invoices show there too.
import { useEffect, useState, type FormEvent } from "react";
import { supabase as db } from "./supabase";
import { openRecord } from "./admin-links";
import { useSubpage } from "./nav-stack";
import { Icon } from "./theme/icons";
import { Card, Empty, StatusPill } from "./theme/ui";
import {
  ContactRows,
  RecordHeader,
  RecordSectionList,
  RecordSections,
  RecordSectionTitle,
  prettyPhone,
  type RecordSection,
} from "./record-layout";
import { CustomerDetailsCard, CustomerNotesCard, PinnedNotes, ServiceAddressesCard } from "./customer-profile";
import { balanceCents, estimateShownStatus, invoiceShownStatus } from "../supabase/functions/_shared/sales-math.mjs";
import { money, personName, shortDate, todayKey } from "./sales-shared";
import "./customer-workspace.css";

export type SalesWork = { estimates: any[]; jobs: any[]; invoices: any[] };
export const EMPTY_WORK: SalesWork = { estimates: [], jobs: [], invoices: [] };

/** One person's estimates, jobs and invoices (newest first). */
export function useSalesWork(memberId: string, refreshKey = 0) {
  const [work, setWork] = useState<SalesWork | null>(null);
  useEffect(() => {
    let live = true;
    const get = async (table: string, fields: string) => {
      const { data, error } = await db.from(table).select(fields).eq("member_id", memberId);
      if (error) console.warn(`${table} not loaded for this profile:`, error.message);
      return (data || []) as any[];
    };
    void Promise.all([
      get("estimates", "id,number,title,status,valid_until,created_at,sent_at,chosen_total"),
      get("jobs", "id,title,status,scheduled_start,completed_at,total"),
      get("invoices", "id,number,status,total,amount_paid,due_date,created_at"),
    ]).then(([estimates, jobs, invoices]) => {
      if (live) setWork(sortWork({ estimates, jobs, invoices }));
    });
    return () => {
      live = false;
    };
  }, [memberId, refreshKey]);
  return work;
}

export function sortWork(w: SalesWork): SalesWork {
  return {
    estimates: [...w.estimates].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))),
    jobs: [...w.jobs].sort((a, b) => String(b.scheduled_start || "").localeCompare(String(a.scheduled_start || ""))),
    invoices: [...w.invoices].sort((a, b) => Number(b.number) - Number(a.number)),
  };
}

/** Short status lines for the section tabs and the phone's section list. */
export function workSummaries(w: SalesWork | null) {
  const today = todayKey();
  if (!w) return { estimates: "Loading…", jobs: "Loading…", invoices: "Loading…", openEstimates: 0, upcomingJobs: 0, owedCents: 0, unpaid: 0 };
  const openEstimates = w.estimates.filter((e) => ["sent", "viewed"].includes(estimateShownStatus(e, today))).length;
  const upcoming = w.jobs.filter((j) => !["completed", "cancelled"].includes(j.status));
  const next = upcoming
    .filter((j) => j.scheduled_start)
    .sort((a, b) => String(a.scheduled_start).localeCompare(String(b.scheduled_start)))[0];
  const unpaidList = w.invoices.filter((i) => ["sent", "viewed"].includes(i.status));
  const owedCents = unpaidList.reduce((s, i) => s + balanceCents(i), 0);
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  return {
    estimates: openEstimates ? `${openEstimates} waiting for an answer` : w.estimates.length ? plural(w.estimates.length, "estimate") : "None yet",
    jobs: next ? `Next ${shortDate(next.scheduled_start)}` : upcoming.length ? `${upcoming.length} to schedule` : w.jobs.length ? plural(w.jobs.length, "job") : "None yet",
    invoices: owedCents ? `${money(owedCents / 100)} owed` : w.invoices.length ? "All paid" : "None yet",
    openEstimates,
    upcomingJobs: upcoming.length,
    owedCents,
    unpaid: unpaidList.length,
  };
}

/** The list for one section, each row opening the record on its own screen. */
export function SalesWorkList({ kind, work, navigate, onNew }: { kind: "estimates" | "jobs" | "invoices"; work: SalesWork | null; navigate: (s: string) => void; onNew?: () => void }) {
  const today = todayKey();
  const title = kind === "estimates" ? "Estimates" : kind === "jobs" ? "Jobs" : "Invoices";
  const newLabel = kind === "estimates" ? "New estimate" : kind === "jobs" ? "Schedule job" : "";
  const rows = work ? work[kind] : [];
  return (
    <Card
      title={title}
      meta={work ? `${rows.length}` : "Loading…"}
      actions={
        onNew && newLabel ? (
          <button type="button" className="ds-btn ds-btn-sm" onClick={onNew}>
            <Icon name="plus" size={14} /> {newLabel}
          </button>
        ) : undefined
      }
    >
      {!work ? (
        <p className="ds-note cw-pad">Loading…</p>
      ) : !rows.length ? (
        <Empty>No {title.toLowerCase()} yet.</Empty>
      ) : (
        <ul className="cw-list">
          {rows.map((r) => {
            const section = kind === "estimates" ? "Estimates" : kind === "jobs" ? "Jobs" : "Invoices";
            const name = kind === "estimates" ? `Estimate #${r.number}${r.title ? ` · ${r.title}` : ""}` : kind === "jobs" ? r.title || "One-time job" : `Invoice #${r.number}`;
            const sub =
              kind === "estimates"
                ? `${r.sent_at ? `Sent ${shortDate(r.sent_at)}` : `Made ${shortDate(r.created_at)}`}${r.chosen_total != null ? ` · ${money(r.chosen_total)}` : ""}`
                : kind === "jobs"
                  ? `${r.scheduled_start ? shortDate(r.scheduled_start) : "No date yet"} · ${money(r.total)}`
                  : `${money(r.total)}${r.due_date ? ` · due ${shortDate(r.due_date)}` : ""}${["sent", "viewed"].includes(r.status) && balanceCents(r) ? ` · ${money(balanceCents(r) / 100)} owed` : ""}`;
            const status = kind === "estimates" ? estimateShownStatus(r, today) : kind === "invoices" ? invoiceShownStatus(r, today) : r.status;
            return (
              <li key={r.id}>
                <button type="button" className="cw-row" onClick={() => openRecord(navigate, { section, recordId: r.id })}>
                  <span className="cw-row-text">
                    <b>{name}</b>
                    <small>{sub}</small>
                  </span>
                  <StatusPill status={status} />
                  <Icon name="chevron" size={16} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

const initialsOf = (m: any) => `${String(m?.first_name || "").charAt(0)}${String(m?.last_name || "").charAt(0)}`.toUpperCase() || "?";
const telHref = (p?: string | null) => (p ? `tel:${String(p).replace(/[^\d+]/g, "")}` : undefined);

export default function CustomerWorkspace({
  customer,
  organizationId,
  showToast,
  navigate,
  newEstimate,
  back,
  onRefresh,
  onDeleted,
}: {
  customer: any;
  organizationId: string;
  showToast: (s: string) => void;
  navigate: (s: string) => void;
  newEstimate: (memberId: string) => void;
  back: () => void;
  onRefresh: () => void | Promise<void>;
  onDeleted: () => void | Promise<void>;
}) {
  const [tab, setTab] = useState("Overview"),
    [editing, setEditing] = useState(false),
    [busy, setBusy] = useState(false),
    [pinKey, setPinKey] = useState(0);
  // The phone's top bar shows "‹ Customers", and back swipe returns to the list.
  useSubpage("Customers", back);
  const work = useSalesWork(customer.id);
  const sum = workSummaries(work);
  const home = customer.properties?.[0];
  const [form, setForm] = useState({ first_name: customer.first_name || "", last_name: customer.last_name || "", email: customer.email || "", phone: customer.phone || "" });
  const scheduleJob = () => {
    sessionStorage.setItem("rewash:new-job-member", String(customer.id));
    navigate("Jobs");
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const email = form.email.trim().toLowerCase();
    if (!form.first_name.trim() || !form.last_name.trim()) return showToast("Enter the customer's first and last name.");
    if (!/^\S+@\S+\.\S+$/.test(email)) return showToast("Enter a valid email address.");
    setBusy(true);
    const { error } = await db
      .from("members")
      .update({ first_name: form.first_name.trim(), last_name: form.last_name.trim(), email, phone: form.phone.trim() || null })
      .eq("id", customer.id);
    setBusy(false);
    if (error) return showToast(`Changes could not be saved: ${error.message}`);
    showToast("Customer saved.");
    setEditing(false);
    await onRefresh();
  };
  const remove = async () => {
    if ((work?.invoices || []).some((i: any) => i.status !== "void"))
      return showToast("This customer has invoices, so they can't be deleted. Void the invoices first if this is a duplicate.");
    if (!window.confirm(`Delete ${personName(customer)}? Their estimates and jobs are deleted too. This can't be undone.`)) return;
    setBusy(true);
    const { data, error } = await db.from("members").delete().eq("id", customer.id).select("id");
    setBusy(false);
    if (error || !data?.length) return showToast(`The customer could not be deleted: ${error?.message || "you may not have permission"}`);
    showToast(`${personName(customer)} deleted.`);
    await onDeleted();
  };
  const sections: RecordSection[] = [
    { key: "Overview", label: "Overview", icon: "user" },
    { key: "Estimates", label: "Estimates", icon: "clipboard", count: sum.openEstimates, summary: sum.estimates },
    { key: "Jobs", label: "Jobs", icon: "briefcase", count: sum.upcomingJobs, summary: sum.jobs },
    { key: "Invoices", label: "Invoices", icon: "receipt", count: sum.unpaid, summary: sum.invoices },
  ];
  const address = [home?.address_line1, home?.city, home?.state].filter(Boolean).join(", ");
  return (
    <section className="admin-page customer-workspace ds-page">
      <button className="ds-back ds-back-inline" onClick={back}>
        <Icon name="back" size={16} /> All customers
      </button>
      <RecordHeader
        initials={initialsOf(customer)}
        name={personName(customer)}
        status={<StatusPill status="one_time" label="One-time customer" tone="info" />}
        subtitle={address || "No service address yet"}
        actions={[
          { label: "Call", icon: "phone", href: telHref(customer.phone), disabled: !customer.phone },
          { label: "Text", icon: "chat", onClick: () => openRecord(navigate, { section: "Inbox", memberId: customer.id }), disabled: !customer.phone },
          { label: "Email", icon: "mail", href: customer.email ? `mailto:${customer.email}` : undefined, disabled: !customer.email },
          { label: "Estimate", icon: "clipboard", onClick: () => newEstimate(customer.id) },
        ]}
        menu={[
          { label: "Edit contact", onClick: () => { setTab("Overview"); setEditing(true); } },
          { label: "Schedule a job", onClick: scheduleJob },
          { label: "New estimate", onClick: () => newEstimate(customer.id) },
          { label: "Delete customer", danger: true, disabled: busy, onClick: () => void remove() },
        ]}
      />
      <RecordSections sections={sections} active={tab} onChange={setTab} />
      <RecordSectionTitle sections={sections} active={tab} />
      {tab === "Overview" && !editing && <RecordSectionList sections={sections} onOpen={setTab} />}
      {tab === "Overview" && <PinnedNotes key={`pin-${customer.id}-${pinKey}`} memberId={customer.id} />}
      {tab === "Overview" &&
        (editing ? (
          <form className="ds-card" onSubmit={save}>
            <div className="ds-card-head">
              <h2>Edit contact</h2>
              <span className="ds-card-meta">Addresses and gate codes are under Service addresses.</span>
            </div>
            <div className="ds-card-body">
              <div className="ds-form-grid">
                {(
                  [
                    ["first_name", "First name", "text"],
                    ["last_name", "Last name", "text"],
                    ["email", "Email", "email"],
                    ["phone", "Mobile phone", "tel"],
                  ] as const
                ).map(([k, label, type]) => (
                  <label className="ds-field" key={k}>
                    {label}
                    <input type={type} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                  </label>
                ))}
              </div>
              <div className="ds-form-actions" style={{ marginTop: 16 }}>
                <button type="button" className="ds-btn" disabled={busy} onClick={() => setEditing(false)}>
                  Cancel
                </button>
                <button className="ds-btn ds-btn-primary" disabled={busy}>
                  {busy ? "Saving…" : "Save changes"}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <>
            <div className="ds-grid-2">
              <Card
                title="Contact"
                actions={
                  <button type="button" className="ds-btn ds-btn-sm" onClick={() => setEditing(true)}>
                    Edit
                  </button>
                }
              >
                <ContactRows
                  rows={[
                    { icon: "mail", label: "Email", value: customer.email || "Not provided", href: customer.email ? `mailto:${customer.email}` : undefined },
                    { icon: "phone", label: "Mobile", value: customer.phone ? prettyPhone(customer.phone) : "Not provided", href: telHref(customer.phone) },
                    { icon: "calendar", label: "Customer since", value: shortDate(customer.created_at) },
                    { icon: "money", label: "Owed now", value: work ? (sum.owedCents ? money(sum.owedCents / 100) : "Nothing") : "…" },
                  ]}
                />
              </Card>
              <CustomerDetailsCard organizationId={organizationId} memberId={customer.id} showToast={showToast} onSaved={() => void onRefresh()} />
            </div>
            <ServiceAddressesCard organizationId={organizationId} memberId={customer.id} showToast={showToast} onChanged={() => void onRefresh()} />
            <CustomerNotesCard organizationId={organizationId} memberId={customer.id} showToast={showToast} onChanged={() => setPinKey((k) => k + 1)} />
            <section className="ds-card ds-danger-card">
              <div className="ds-item">
                <div className="ds-item-body">
                  <b>Delete customer</b>
                  <small>Removes this customer with their estimates and jobs. Customers with invoices can&apos;t be deleted.</small>
                </div>
                <button type="button" className="ds-btn ds-btn-danger" disabled={busy} onClick={() => void remove()}>
                  Delete customer
                </button>
              </div>
            </section>
          </>
        ))}
      {tab === "Estimates" && <SalesWorkList kind="estimates" work={work} navigate={navigate} onNew={() => newEstimate(customer.id)} />}
      {tab === "Jobs" && <SalesWorkList kind="jobs" work={work} navigate={navigate} onNew={scheduleJob} />}
      {tab === "Invoices" && <SalesWorkList kind="invoices" work={work} navigate={navigate} />}
    </section>
  );
}
