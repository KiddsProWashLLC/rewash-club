"use client";
import "./agreements-admin.css";
import "./agreements-filters.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase as db } from "./supabase";
import {
  CARE_SERVICES as DEFAULT_CARE_SERVICES,
  CARE_TERMS,
  DEFAULT_BENEFITS,
  DEFAULT_SCHEDULE,
} from "./agreement-content";
import { chunk, RESENDABLE_AGREEMENT } from "./plan-helpers";
const scheduleFromTemplate = (visits: Record<string, string[]> = {}) => {
  const schedule: Record<string, number[]> = {};
  for (const quarter of [1, 2, 3, 4])
    for (const service of visits[String(quarter)] || [])
      schedule[service] = [...(schedule[service] || []), quarter];
  return schedule;
};
const servicesFromSchedule = (schedule: Record<string, number[]>) =>
  Object.keys(schedule).map(
    (name) =>
      [
        name,
        DEFAULT_CARE_SERVICES.find(([service]) => service === name)?.[1] || "",
      ] as [string, string],
  );
const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    n || 0,
  );
const monthly = (a: any) =>
  Number(a.recurring_amount || 0) *
  ({ monthly: 1, quarterly: 1 / 3, annual: 1 / 12 }[
    a.billing_frequency as "monthly"
  ] || 1);
const annual = (a: any) =>
  a.annual_recurring_value === "" || a.annual_recurring_value == null
    ? monthly(a) * 12
    : Number(a.annual_recurring_value);
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const cycleMonths = (start: string): Record<string, string> => {
  if (!start)
    return {
      "1": "Start month",
      "2": "3 months later",
      "3": "6 months later",
      "4": "9 months later",
    };
  const month = Number(start.slice(5, 7)) - 1;
  return Object.fromEntries(
    [1, 2, 3, 4].map((visit) => [
      String(visit),
      MONTHS[(month + (visit - 1) * 3) % 12],
    ]),
  );
};
const empty = {
  member_id: "",
  property_id: "",
  title: "CARE Maintenance Agreement",
  starts_on: "",
  expires_on: "",
  billing_frequency: "monthly",
  recurring_amount: "240",
  annual_recurring_value: "",
  setup_amount: "720",
  terms: CARE_TERMS.map((x, i) => i + 1 + ". " + x[0] + " — " + x[1]).join(
    "\n\n",
  ),
  internal_notes: "",
  service_schedule: DEFAULT_SCHEDULE,
  visit_months: { "1": "January", "2": "April", "3": "July", "4": "October" },
  included_benefits: DEFAULT_BENEFITS,
  terms_version: "CARE-2026.1",
};
// A sent or viewed agreement whose acceptance link has run out shows as
// Expired; resending it issues a fresh link.
const shownStatus = (a: any): string =>
  ["sent", "viewed"].includes(a.status) &&
  a.public_token_expires_at &&
  new Date(a.public_token_expires_at) < new Date()
    ? "expired"
    : String(a.status);

export default function AgreementsAdmin({
  organizationId,
  portalSlug,
  showToast,
  programName = "Service Plan",
}: {
  organizationId: string;
  portalSlug?: string;
  showToast: (s: string) => void;
  programName?: string;
}) {
  const draftKey = `rewash:agreement-draft:${organizationId}`;
  const storedDraft = useRef<any>(
    (() => {
      if (typeof window === "undefined") return null;
      try {
        return JSON.parse(sessionStorage.getItem(draftKey) || "null");
      } catch {
        return null;
      }
    })(),
  ).current;
  const [members, setMembers] = useState<any[]>([]),
    [agreements, setAgreements] = useState<any[]>([]),
    [form, setForm] = useState<any>(storedDraft?.form || { ...empty }),
    [agreementDefaults, setAgreementDefaults] = useState<any>({ ...empty }),
    [serviceDefinitions, setServiceDefinitions] = useState<
      ReadonlyArray<readonly [string, string]>
    >(DEFAULT_CARE_SERVICES),
    [visitLabels, setVisitLabels] = useState(["Q1", "Q2", "Q3", "Q4"]),
    [open, setOpen] = useState(Boolean(storedDraft?.open)),
    [saving, setSaving] = useState(false),
    [sendingId, setSendingId] = useState(""),
    [filter, setFilter] = useState("all"),
    [planFilter, setPlanFilter] = useState("all"),
    [minArr, setMinArr] = useState(""),
    [maxArr, setMaxArr] = useState(""),
    [memberSearch, setMemberSearch] = useState(""),
    [search, setSearch] = useState("");
  const CARE_SERVICES = serviceDefinitions;
  const builderRef = useRef<HTMLFormElement>(null),
    customerRef = useRef<HTMLSelectElement>(null);
  const load = async () => {
    const m = await db
        .from("members")
        .select(
          "id,first_name,last_name,email,properties(id,address_line1),memberships(plan_name)",
        )
        .eq("organization_id", organizationId)
        .order("last_name"),
      memberRows = m.data || [],
      ids = memberRows.map((x) => x.id);
    // Load in batches: passing hundreds of member ids in one request overflows the URL.
    const batches = await Promise.all(
      chunk(ids).map((batch) =>
        db
          .from("service_agreements")
          .select(
            "*,members(first_name,last_name,email,memberships(plan_name)),properties(address_line1),service_agreement_items(*)",
          )
          .in("member_id", batch),
      ),
    );
    const failed = batches.find((result) => result.error);
    if (m.error || failed)
      showToast(
        `Agreements could not be fully loaded: ${(m.error || failed?.error)?.message}`,
      );
    const a = {
      data: batches
        .flatMap((result) => result.data || [])
        .sort((x, y) =>
          String(y.created_at).localeCompare(String(x.created_at)),
        ),
    };
    setMembers(memberRows);
    setAgreements(a.data || []);
    const pending = sessionStorage.getItem("rewash:new-agreement-member"),
      target = memberRows.find((x) => x.id === pending);
    if (target) {
      sessionStorage.removeItem("rewash:new-agreement-member");
      setForm((current: any) => ({
        ...current,
        member_id: target.id,
        property_id: target.properties?.[0]?.id || "",
        title: `${programName} Service Agreement`,
      }));
      setOpen(true);
      setTimeout(() => {
        builderRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
        customerRef.current?.focus({ preventScroll: true });
      }, 80);
    }
  };
  useEffect(() => {
    void load();
  }, [organizationId]);
  useEffect(() => {
    if (open)
      sessionStorage.setItem(draftKey, JSON.stringify({ open: true, form }));
    else sessionStorage.removeItem(draftKey);
  }, [draftKey, form, open]);
  useEffect(() => {
    db.from("organization_templates")
      .select("agreement_terms,included_benefits,visit_services")
      .eq("organization_id", organizationId)
      .maybeSingle()
      .then(({ data }) => {
        const templateSchedule = data?.visit_services
            ? scheduleFromTemplate(data.visit_services)
            : DEFAULT_SCHEDULE,
          next = {
            ...empty,
            title: `${programName} Maintenance Agreement`,
            terms_version: "2026.1",
            terms: data?.agreement_terms || empty.terms,
            included_benefits: data?.included_benefits || DEFAULT_BENEFITS,
            service_schedule: templateSchedule,
          };
        setAgreementDefaults(next);
        setServiceDefinitions(servicesFromSchedule(templateSchedule));
        setVisitLabels(
          [0, 1, 2, 3].map(
            (index) =>
              data?.visit_services?._labels?.[index]?.trim() || `Q${index + 1}`,
          ),
        );
        setForm((current: any) =>
          storedDraft?.open
            ? current
            : current.member_id
              ? {
                  ...next,
                  member_id: current.member_id,
                  property_id: current.property_id,
                }
              : next,
        );
      });
  }, [organizationId, programName]);
  const visible = useMemo(
    () =>
      agreements.filter((a) => {
        const plan = String(
            a.members?.memberships?.[0]?.plan_name || a.title || "",
          ).toLowerCase(),
          value = annual(a);
        return (
          (filter === "all" || shownStatus(a) === filter) &&
          (planFilter === "all" || plan.includes(planFilter)) &&
          (!minArr || value >= Number(minArr)) &&
          (!maxArr || value <= Number(maxArr)) &&
          [
            a.title,
            a.members?.first_name,
            a.members?.last_name,
            a.members?.email,
            a.properties?.address_line1,
          ]
            .join(" ")
            .toLowerCase()
            .includes(search.toLowerCase())
        );
      }),
    [agreements, filter, planFilter, minArr, maxArr, search],
  );
  const accepted = visible.filter((a) => a.status === "accepted"),
    decided = visible.filter((a) =>
      ["accepted", "declined"].includes(a.status),
    ),
    mrr = accepted.reduce((s, a) => s + monthly(a), 0),
    arr = accepted.reduce((s, a) => s + annual(a), 0),
    pipeline = visible
      .filter((a) => ["sent", "viewed"].includes(a.status))
      .reduce((s, a) => s + annual(a), 0);
  const chooseMember = (id: string) => {
    const m = members.find((x) => x.id === id);
    setForm({
      ...form,
      member_id: id,
      property_id: m?.properties?.[0]?.id || "",
    });
  };
  const toggleService = (service: string, q: number) => {
    const current = form.service_schedule[service] || [];
    setForm({
      ...form,
      service_schedule: {
        ...form.service_schedule,
        [service]: current.includes(q)
          ? current.filter((x: number) => x !== q)
          : [...current, q].sort(),
      },
    });
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const payload = {
      ...form,
      service_schedule: { ...form.service_schedule, _labels: visitLabels },
      recurring_amount: Number(form.recurring_amount),
      annual_recurring_value:
        form.annual_recurring_value === ""
          ? monthly(form) * 12
          : Number(form.annual_recurring_value),
      setup_amount: Number(form.setup_amount),
      starts_on: form.starts_on || null,
      expires_on: form.expires_on || null,
    };
    const { data, error } = await db
      .from("service_agreements")
      .insert(payload)
      .select()
      .single();
    if (error) {
      showToast(error.message);
      setSaving(false);
      return;
    }
    await db.from("service_agreement_events").insert({
      agreement_id: data.id,
      event_type: "created",
      actor_type: "admin",
    });
    setOpen(false);
    setForm({ ...agreementDefaults });
    setSaving(false);
    showToast("Agreement created");
    await load();
  };
  const send = async (a: any) => {
    if (sendingId) return;
    setSendingId(a.id);
    const sentAt = new Date().toISOString();
    const { error } = await db
      .from("service_agreements")
      .update({ status: "sent", sent_at: sentAt, updated_at: sentAt })
      .eq("id", a.id);
    if (error) {
      showToast(error.message);
      setSendingId("");
      return;
    }
    const [note, email] = await Promise.all([
      db.from("notifications").insert({
        member_id: a.member_id,
        kind: "agreement",
        title: `Your ${programName} agreement is ready`,
        body: `${a.title} is ready to review and accept in your ${programName} portal.`,
        target_type: "agreement",
        target_id: a.id,
      }),
      db.functions.invoke("send-agreement-email", {
        body: { agreement_id: a.id, origin: window.location.origin },
      }),
    ]);
    let emailError = email.data?.error || email.error?.message || "";
    if (email.error && "context" in email.error) {
      try {
        const details = await (email.error as any).context.json();
        emailError = details?.error || emailError;
      } catch {}
    }
    await db.from("service_agreement_events").insert({
      agreement_id: a.id,
      event_type: "sent",
      actor_type: "admin",
      note:
        email.error || email.data?.error
          ? `Email failed: ${emailError || "Unknown provider error"}`
          : `Email accepted by provider for ${a.members?.email || "member"}${email.data?.email_id ? ` · Delivery ${email.data.email_id}` : ""}`,
    });
    if (email.error || email.data?.error)
      showToast("Agreement is in the portal, but email failed: " + emailError);
    else if (note.error)
      showToast(
        `Email accepted for ${a.members?.email}, but the portal alert failed.`,
      );
    else
      showToast(
        `Agreement sent by email${email.data?.sms?.sent ? " and text" : ""} to ${a.members?.email}.`,
      );
    await load();
    setSendingId("");
  };
  const status = (a: any) => shownStatus(a).replaceAll("_", " ");
  const removeAgreement = async (a: any) => {
    if (
      !window.confirm(
        `Permanently delete ${a.title}? The member will immediately lose access.`,
      )
    )
      return;
    const { error } = await db
      .from("service_agreements")
      .delete()
      .eq("id", a.id);
    if (error)
      return showToast(`Agreement could not be deleted: ${error.message}`);
    showToast("Agreement deleted from admin and member portal.");
    await load();
  };
  const startAgreement = async () => {
    const { data } = await db
      .from("organization_templates")
      .select("agreement_terms,included_benefits,visit_services")
      .eq("organization_id", organizationId)
      .maybeSingle();
    const templateSchedule = data?.visit_services
      ? scheduleFromTemplate(data.visit_services)
      : DEFAULT_SCHEDULE;
    const latest = {
      ...empty,
      title: `${programName} Maintenance Agreement`,
      terms_version: "2026.1",
      terms: data?.agreement_terms || empty.terms,
      included_benefits: data?.included_benefits || DEFAULT_BENEFITS,
      service_schedule: templateSchedule,
    };
    setAgreementDefaults(latest);
    setServiceDefinitions(servicesFromSchedule(templateSchedule));
    setVisitLabels(
      [0, 1, 2, 3].map(
        (index) =>
          data?.visit_services?._labels?.[index]?.trim() || `Q${index + 1}`,
      ),
    );
    setForm(latest);
    setOpen(true);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        builderRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
        customerRef.current?.focus({ preventScroll: true });
      }),
    );
  };
  return (
    <section className="admin-page agreements-admin">
      <div className="page-title-row">
        <div>
          <p className="eyebrow">{programName.toUpperCase()} SERVICE CRM</p>
          <h1>Agreements & revenue</h1>
          <p>
            Create service agreements, monitor acceptance, and understand
            recurring revenue.
          </p>
        </div>
        <button className="primary" onClick={startAgreement}>
          + New agreement
        </button>
      </div>
      <div className="agreement-kpis">
        <article>
          <small>ACTIVE MRR</small>
          <b>{money(mrr)}</b>
          <span>{accepted.length} accepted agreements in view</span>
        </article>
        <article>
          <small>ACTIVE ARR</small>
          <b>{money(arr)}</b>
          <span>Reported annual value in view</span>
        </article>
        <article>
          <small>PENDING ARR</small>
          <b>{money(pipeline)}</b>
          <span>Sent or viewed pipeline</span>
        </article>
        <article>
          <small>ACCEPTANCE RATE</small>
          <b>
            {decided.length
              ? Math.round((accepted.length / decided.length) * 100)
              : 0}
            %
          </b>
          <span>
            {visible.filter((a) => a.status === "sent").length} awaiting
            response
          </span>
        </article>
      </div>
      {open && (
        <form
          ref={builderRef}
          className="agreement-builder"
          onSubmit={save}
          tabIndex={-1}
        >
          <div className="agreement-builder-head">
            <div className="agreement-builder-title">
              <span aria-hidden="true">✦</span>
              <div>
                <p className="eyebrow">CREATE AN AGREEMENT</p>
                <h2>Set up the customer’s service plan</h2>
                <p>
                  Choose the customer, pricing, schedule, and services. You can
                  review everything before sending.
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close agreement form"
              onClick={() => setOpen(false)}
            >
              ×
            </button>
          </div>
          <div className="agreement-form-grid">
            <label className="wide">
              Find customer
              <input
                type="search"
                placeholder="Search name, email, or address"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
              />
            </label>
            <label>
              Customer
              <select
                ref={customerRef}
                required
                value={form.member_id}
                onChange={(e) => chooseMember(e.target.value)}
              >
                <option value="">Choose a member…</option>
                {members
                  .filter((m) =>
                    `${m.first_name} ${m.last_name} ${m.email} ${m.properties?.[0]?.address_line1 || ""}`
                      .toLowerCase()
                      .includes(memberSearch.toLowerCase()),
                  )
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.first_name} {m.last_name} · {m.email}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Agreement title
              <input
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </label>
            <label>
              Start date
              <input
                type="date"
                value={form.starts_on}
                onChange={(e) =>
                  setForm({
                    ...form,
                    starts_on: e.target.value,
                    visit_months: cycleMonths(e.target.value),
                  })
                }
              />
            </label>
            <label>
              Billing frequency
              <select
                value={form.billing_frequency}
                onChange={(e) =>
                  setForm({ ...form, billing_frequency: e.target.value })
                }
              >
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="annual">Annual</option>
              </select>
            </label>
            <label>
              Recurring charge
              <input
                type="number"
                min="0"
                step=".01"
                required
                value={form.recurring_amount}
                onChange={(e) =>
                  setForm({ ...form, recurring_amount: e.target.value })
                }
              />
            </label>
            <label>
              Initial / setup charge
              <input
                type="number"
                min="0"
                step=".01"
                value={form.setup_amount}
                onChange={(e) =>
                  setForm({ ...form, setup_amount: e.target.value })
                }
              />
            </label>
            <label className="wide">
              Customer terms
              <textarea
                rows={4}
                value={form.terms}
                onChange={(e) => setForm({ ...form, terms: e.target.value })}
              />
            </label>
            <label className="wide">
              Internal notes
              <textarea
                rows={2}
                value={form.internal_notes}
                onChange={(e) =>
                  setForm({ ...form, internal_notes: e.target.value })
                }
              />
            </label>
          </div>
          <section className="agreement-schedule-builder">
            <div>
              <p className="eyebrow">FOUR-VISIT SERVICE SCHEDULE</p>
              <h3>The start date becomes the Initial Visit</h3>
              <small>
                Later visits follow every three months. You can reschedule exact
                dates in the Visit Manager.
              </small>
            </div>
            <div className="quarter-months">
              {[1, 2, 3, 4].map((q) => (
                <label key={q}>
                  {visitLabels[q - 1]}
                  <input
                    readOnly
                    value={cycleMonths(form.starts_on)[String(q)]}
                  />
                </label>
              ))}
            </div>
            <div className="schedule-table">
              <div className="schedule-row schedule-head">
                <b>Service</b>
                {[1, 2, 3, 4].map((q) => (
                  <b key={q}>{visitLabels[q - 1]}</b>
                ))}
              </div>
              {CARE_SERVICES.map(([service, copy]) => (
                <div className="schedule-row" key={service}>
                  <span>
                    <b>{service}</b>
                    {copy && <small>{copy}</small>}
                  </span>
                  {[1, 2, 3, 4].map((q) => (
                    <label
                      key={q}
                      aria-label={`${service} for ${visitLabels[q - 1]}`}
                    >
                      <input
                        type="checkbox"
                        checked={(
                          form.service_schedule[service] || []
                        ).includes(q)}
                        onChange={() => toggleService(service, q)}
                      />
                      <i>✓</i>
                    </label>
                  ))}
                </div>
              ))}
            </div>
            <div className="agreement-benefits">
              <b>Included monthly benefits</b>
              {form.included_benefits.map((benefit: string, i: number) => (
                <label key={i}>
                  ✓
                  <input
                    value={benefit}
                    onChange={(e) => {
                      const next = [...form.included_benefits];
                      next[i] = e.target.value;
                      setForm({ ...form, included_benefits: next });
                    }}
                  />
                </label>
              ))}
            </div>
          </section>
          <div className="agreement-preview-total">
            <span>
              Customer MRR <b>{money(monthly(form))}</b>
            </span>
            <span>
              Customer ARR <b>{money(monthly(form) * 12)}</b>
            </span>
            <span>
              First invoice{" "}
              <b>
                {money(
                  Number(form.recurring_amount || 0) +
                    Number(form.setup_amount || 0),
                )}
              </b>
            </span>
          </div>
          <div className="agreement-actions">
            <button type="button" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button className="primary" disabled={saving}>
              {saving ? "Creating…" : "Create draft"}
            </button>
          </div>
        </form>
      )}
      <article className="agreement-list">
        <div className="admin-section-head">
          <div>
            <p className="eyebrow">AGREEMENT PIPELINE</p>
            <h2>Customer agreements</h2>
          </div>
          <span>{visible.length} shown</span>
        </div>
        <div className="agreement-tools">
          <input
            placeholder="Search name, email, address, or agreement…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All statuses</option>
            {[
              "draft",
              "sent",
              "viewed",
              "accepted",
              "declined",
              "expired",
              "cancelled",
            ].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value)}
          >
            <option value="all">All plans</option>
            <option value="roof">Roof only</option>
            <option value="care">Full CARE</option>
          </select>
          <input
            className="revenue-filter"
            type="number"
            min="0"
            placeholder="Minimum ARR"
            value={minArr}
            onChange={(e) => setMinArr(e.target.value)}
          />
          <input
            className="revenue-filter"
            type="number"
            min="0"
            placeholder="Maximum ARR"
            value={maxArr}
            onChange={(e) => setMaxArr(e.target.value)}
          />
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setFilter("all");
              setPlanFilter("all");
              setMinArr("");
              setMaxArr("");
            }}
          >
            Clear filters
          </button>
        </div>
        {visible.length ? (
          visible.map((a) => (
            <div className="agreement-row" key={a.id}>
              <div className="agreement-customer">
                <span>
                  {a.members?.first_name?.[0]}
                  {a.members?.last_name?.[0]}
                </span>
                <div>
                  <b>
                    {a.members?.first_name} {a.members?.last_name}
                  </b>
                  <small>
                    {a.title} · {a.properties?.address_line1 || "Property"}
                  </small>
                </div>
              </div>
              <div>
                <small>MRR</small>
                <b>{money(monthly(a))}</b>
              </div>
              <div>
                <small>ARR</small>
                <b>{money(annual(a))}</b>
              </div>
              <em data-status={shownStatus(a)}>{status(a)}</em>
              <div className="agreement-row-actions">
                {a.status === "draft" && (
                  <button
                    className="primary agreement-send"
                    disabled={Boolean(sendingId)}
                    onClick={() => send(a)}
                  >
                    {sendingId === a.id ? "Sending…" : "Send agreement"}
                  </button>
                )}
                {RESENDABLE_AGREEMENT.includes(a.status) && (
                  <button
                    className="agreement-resend"
                    disabled={Boolean(sendingId)}
                    onClick={() => send(a)}
                  >
                    {sendingId === a.id ? "Resending…" : "Resend email"}
                  </button>
                )}
                {a.status === "accepted" && (
                  <span>
                    Accepted{" "}
                    {a.accepted_at
                      ? new Date(a.accepted_at).toLocaleDateString()
                      : ""}
                  </span>
                )}
                <button
                  className="agreement-delete"
                  onClick={() => removeAgreement(a)}
                >
                  Delete
                </button>
              </div>
            </div>
          ))
        ) : (
          <div className="admin-empty">No agreements match this view.</div>
        )}
      </article>
    </section>
  );
}
