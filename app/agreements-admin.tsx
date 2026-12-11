"use client";
import { fetchAll } from "./fetch-all";
import { Icon } from "./theme/icons";
import { Empty, PageHead, Stat, StatusPill, humanize, initialsOf } from "./theme/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase as db } from "./supabase";
import { primaryFirst } from "./primary-home";
import { draftKey as formDraftKey, readDraft } from "./form-draft";
import {
  CARE_SERVICES as DEFAULT_CARE_SERVICES,
  CARE_TERMS,
  DEFAULT_BENEFITS,
  DEFAULT_SCHEDULE,
} from "./agreement-content";
import { chunk, cycleMonths, quarterCaption } from "./plan-helpers";
import { emailAgreement } from "./agreement-actions";
import AgreementDetail from "./agreement-detail";
import { useOpenTarget } from "./admin-links";
import NewPlan from "./new-plan";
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
  ({ monthly: 1, quarterly: 1 / 3, semiannual: 1 / 6, annual: 1 / 12 }[
    a.billing_frequency as "monthly"
  ] || 1);
const annual = (a: any) =>
  a.annual_recurring_value === "" || a.annual_recurring_value == null
    ? monthly(a) * 12
    : Number(a.annual_recurring_value);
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
    [search, setSearch] = useState(""),
    [detailId, setDetailId] = useState(""),
    [createdLink, setCreatedLink] = useState(""),
    [loaded, setLoaded] = useState(false),
    [planFor, setPlanFor] = useState<string | null>(null);
  const CARE_SERVICES = serviceDefinitions;
  const builderRef = useRef<HTMLFormElement>(null),
    customerRef = useRef<HTMLSelectElement>(null);
  const load = async () => {
    const m = await fetchAll(() =>
        db
          .from("members")
          .select(
            "id,first_name,last_name,email,properties(id,address_line1,is_primary,created_at,square_feet),memberships(plan_name)",
          )
          .eq("organization_id", organizationId)
          .order("last_name")
          .order("id"),
      ),
      memberRows = primaryFirst(m.data || []),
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
    setLoaded(true);
    const pending = sessionStorage.getItem("rewash:new-agreement-member"),
      target = memberRows.find((x) => x.id === pending);
    if (target) {
      sessionStorage.removeItem("rewash:new-agreement-member");
      setPlanFor(target.id);
    } else if (readDraft(formDraftKey("new-plan", organizationId))) {
      // A new plan was left half done: open it again where it was.
      setPlanFor((current) => current ?? "");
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
  // Links from a member page or an alert open that member's newest agreement.
  useOpenTarget("Agreements", loaded, (target) => {
    if (target.create) {
      // Quick-create: the new plan form, for this member when one was picked.
      setDetailId("");
      return setPlanFor(target.memberId || "");
    }
    const match =
      agreements.find((a) => a.id === target.agreementId) ||
      agreements.find((a) => a.member_id === target.memberId);
    if (match) setDetailId(match.id);
    else if (target.memberId) showToast("That member has no agreement yet. Use New plan to send one.");
  });
  const detail = agreements.find((a) => a.id === detailId);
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
    const result = await emailAgreement(a, programName);
    showToast(result.message);
    await load();
    setSendingId("");
  };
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
    setDetailId("");
    showToast("Agreement deleted from admin and member portal.");
    await load();
  };
  const startAgreement = async (memberId?: string) => {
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
    const member = memberId ? members.find((x) => x.id === memberId) : undefined;
    setForm(
      member
        ? { ...latest, member_id: member.id, property_id: member.properties?.[0]?.id || "" }
        : latest,
    );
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
    <section className="admin-page agreements-admin ds-page">
      <PageHead
        title="Agreements"
        subtitle="Create service agreements, track signatures and see recurring revenue."
        actions={
          <>
            <button className="ds-btn" onClick={() => startAgreement()}>
              Custom agreement
            </button>
            <button className="ds-btn ds-btn-primary" onClick={() => setPlanFor("")}>
              <Icon name="plus" size={16} /> New plan
            </button>
          </>
        }
      />
      <div className="ds-stats">
        <Stat label="Monthly recurring" value={money(mrr)} sub={`${accepted.length} signed in view`} />
        <Stat label="Yearly recurring" value={money(arr)} sub="Signed agreements in view" />
        <Stat label="Waiting on signature" value={money(pipeline)} sub="Yearly value of sent or viewed" />
        <Stat
          label="Signed rate"
          value={`${decided.length ? Math.round((accepted.length / decided.length) * 100) : 0}%`}
          sub={`${visible.filter((a) => a.status === "sent").length} awaiting response`}
        />
      </div>
      {open && (
        <form
          ref={builderRef}
          className="ds-card agreement-builder-v2"
          onSubmit={save}
          tabIndex={-1}
        >
          <div className="ds-card-head">
            <h2>New agreement</h2>
            <span className="ds-card-meta">You can review everything before sending.</span>
            <div className="ds-card-actions">
              <button
                type="button"
                className="ds-btn ds-btn-ghost ds-btn-sm"
                aria-label="Close agreement form"
                onClick={() => setOpen(false)}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          </div>
          <div className="ds-card-body ds-page" style={{ gap: 24 }}>
            <div>
              <h3 className="ds-section-title">Customer and pricing</h3>
              <div className="ds-form-grid">
                <label className="ds-field">
                  Find customer
                  <input
                    type="search"
                    placeholder="Search name, email or address"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                  />
                </label>
                <label className="ds-field">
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
                <label className="ds-field">
                  Agreement title
                  <input
                    required
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                  />
                </label>
                <label className="ds-field">
                  Start date <small>Becomes the Initial Visit</small>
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
                <label className="ds-field">
                  Billing frequency
                  <select
                    value={form.billing_frequency}
                    onChange={(e) =>
                      setForm({ ...form, billing_frequency: e.target.value })
                    }
                  >
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="semiannual">Twice a year</option>
                    <option value="annual">Annual</option>
                  </select>
                </label>
                <label className="ds-field">
                  Recurring charge ($)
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
                <label className="ds-field">
                  Setup charge ($) <small>Optional</small>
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
              </div>
            </div>
            <div>
              <h3 className="ds-section-title">Visit schedule</h3>
              <p className="ds-note" style={{ marginBottom: 12 }}>
                Each column is a calendar quarter. The start month picks visit 1 and the plan goes around the year from there, so an April start does Q2, Q3, Q4, then Q1. Exact dates can be changed later in Visits &amp; services.
              </p>
              <div className="ds-table-wrap ds-bordered">
                <table className="ds-table ds-matrix">
                  <thead>
                    <tr>
                      <th>Service</th>
                      {[1, 2, 3, 4].map((q) => (
                        <th key={q} className="ds-center">
                          {visitLabels[q - 1]}
                          <small>{quarterCaption(form.starts_on, q)}</small>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {CARE_SERVICES.map(([service, copy]) => (
                      <tr key={service}>
                        <td>
                          <b>{service}</b>
                          {copy && <small className="ds-cell-sub">{copy}</small>}
                        </td>
                        {[1, 2, 3, 4].map((q) => (
                          <td key={q} className="ds-center">
                            <input
                              type="checkbox"
                              className="ds-box"
                              aria-label={`${service} for ${visitLabels[q - 1]}`}
                              checked={(form.service_schedule[service] || []).includes(q)}
                              onChange={() => toggleService(service, q)}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="ds-form-grid">
              <div className="ds-field">
                Included monthly benefits
                {form.included_benefits.map((benefit: string, i: number) => (
                  <input
                    key={i}
                    aria-label={`Benefit ${i + 1}`}
                    value={benefit}
                    onChange={(e) => {
                      const next = [...form.included_benefits];
                      next[i] = e.target.value;
                      setForm({ ...form, included_benefits: next });
                    }}
                  />
                ))}
              </div>
              <div className="ds-field">
                <label className="ds-field">
                  Customer terms
                  <textarea
                    rows={4}
                    value={form.terms}
                    onChange={(e) => setForm({ ...form, terms: e.target.value })}
                  />
                </label>
                <label className="ds-field">
                  Internal notes <small>Only your team sees these</small>
                  <textarea
                    rows={2}
                    value={form.internal_notes}
                    onChange={(e) =>
                      setForm({ ...form, internal_notes: e.target.value })
                    }
                  />
                </label>
              </div>
            </div>
          </div>
          <div className="ds-card-foot">
            <dl className="ds-totals">
              <div>
                <dt>Monthly</dt>
                <dd>{money(monthly(form))}</dd>
              </div>
              <div>
                <dt>Yearly</dt>
                <dd>{money(monthly(form) * 12)}</dd>
              </div>
              <div>
                <dt>First invoice</dt>
                <dd>
                  {money(
                    Number(form.recurring_amount || 0) +
                      Number(form.setup_amount || 0),
                  )}
                </dd>
              </div>
            </dl>
            <div className="ds-form-actions">
              <button type="button" className="ds-btn" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button className="ds-btn ds-btn-primary" disabled={saving}>
                {saving ? "Creating…" : "Create draft"}
              </button>
            </div>
          </div>
        </form>
      )}
      <section className="ds-card">
        <div className="ds-toolbar">
          <input
            className="ds-search"
            aria-label="Search agreements"
            placeholder="Search name, email, address or agreement"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Status"
            style={{ width: 150 }}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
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
              <option key={s} value={s}>
                {s === "accepted" ? "Signed" : humanize(s)}
              </option>
            ))}
          </select>
          <select
            aria-label="Plan"
            style={{ width: 140 }}
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value)}
          >
            <option value="all">All plans</option>
            <option value="roof">Roof only</option>
            <option value="care">Full plan</option>
          </select>
          <input
            aria-label="Minimum yearly value"
            style={{ width: 130 }}
            type="number"
            min="0"
            placeholder="Min $/yr"
            value={minArr}
            onChange={(e) => setMinArr(e.target.value)}
          />
          <input
            aria-label="Maximum yearly value"
            style={{ width: 130 }}
            type="number"
            min="0"
            placeholder="Max $/yr"
            value={maxArr}
            onChange={(e) => setMaxArr(e.target.value)}
          />
          {(search || filter !== "all" || planFilter !== "all" || minArr || maxArr) && (
            <button
              type="button"
              className="ds-btn ds-btn-ghost ds-btn-sm"
              onClick={() => {
                setSearch("");
                setFilter("all");
                setPlanFilter("all");
                setMinArr("");
                setMaxArr("");
              }}
            >
              Clear
            </button>
          )}
          <span className="ds-card-meta">{visible.length} shown</span>
        </div>
        {visible.length ? (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th className="ds-num">Monthly</th>
                  <th className="ds-num ds-hide-sm">Yearly</th>
                  <th>Status</th>
                  <th className="ds-hide-sm" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {visible.map((a) => (
                  <tr
                    key={a.id}
                    className="ad-row"
                    tabIndex={0}
                    aria-label={`Open agreement for ${a.members?.first_name || ""} ${a.members?.last_name || ""}`}
                    onClick={() => setDetailId(a.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && e.target === e.currentTarget) setDetailId(a.id);
                    }}
                  >
                    <td>
                      <div className="ds-who">
                        <div className="ds-avatar">
                          {initialsOf(a.members?.first_name, a.members?.last_name)}
                        </div>
                        <span>
                          <b>
                            {a.members?.first_name} {a.members?.last_name}
                          </b>
                          <small>
                            {a.title} · {a.properties?.address_line1 || "Property"}
                          </small>
                        </span>
                      </div>
                    </td>
                    <td className="ds-num">{money(monthly(a))}</td>
                    <td className="ds-num ds-hide-sm">{money(annual(a))}</td>
                    <td>
                      <StatusPill status={shownStatus(a)} label={shownStatus(a) === "accepted" ? "Signed" : undefined} />
                      {a.status === "accepted" && a.accepted_at && (
                        <small className="ds-cell-sub">
                          {new Date(a.accepted_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                        </small>
                      )}
                    </td>
                    {/* On phones the whole row opens the agreement, so the buttons hide to give the name room. */}
                    <td className="ds-hide-sm">
                      <div className="ds-item-actions">
                        {a.status === "draft" && (
                          <button
                            className="ds-btn ds-btn-sm ds-btn-primary"
                            disabled={Boolean(sendingId)}
                            onClick={(e) => {
                              e.stopPropagation();
                              void send(a);
                            }}
                          >
                            {sendingId === a.id ? "Sending…" : "Send"}
                          </button>
                        )}
                        <button
                          className="ds-btn ds-btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetailId(a.id);
                          }}
                        >
                          Open
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>No agreements match this view.</Empty>
        )}
      </section>
      {detail && (
        <AgreementDetail
          key={detail.id}
          agreement={detail}
          shownStatus={shownStatus(detail)}
          programName={programName}
          visitLabels={visitLabels}
          showToast={showToast}
          onChanged={load}
          onDelete={removeAgreement}
          onClose={() => {
            setDetailId("");
            setCreatedLink("");
          }}
          initialLink={detail.id === detailId ? createdLink : ""}
        />
      )}
      {planFor !== null && (
        <NewPlan
          initialMemberId={planFor || undefined}
          organizationId={organizationId}
          programName={programName}
          members={members}
          defaults={agreementDefaults}
          visitLabels={visitLabels}
          lastPrice={agreements[0] || null}
          showToast={showToast}
          onCreated={async (id, link) => {
            setPlanFor(null);
            await load();
            setCreatedLink(link || "");
            setDetailId(id);
          }}
          onCustomize={(memberId) => {
            setPlanFor(null);
            void startAgreement(memberId);
          }}
          onClose={() => setPlanFor(null)}
        />
      )}
    </section>
  );
}
