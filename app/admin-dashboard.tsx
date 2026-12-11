"use client";
import { companyTimeZone } from "./company-time.mjs";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
import { fetchAll } from "./fetch-all";
import "./admin-dashboard.css";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { primaryFirst } from "./primary-home";
import { Icon } from "./theme/icons";
import { openReschedule, useScheduleChanged } from "./reschedule";
import { openRecord } from "./admin-links";
import { DEFAULT_FEATURES, type BusinessFeatures } from "./business-features";
import { oneTimeStats } from "./one-time-stats";
import "./upcoming-payments.css";
import { pastDue, sumAmount, upcomingCharges, whenLabel, within } from "./upcoming-payments-math";
const money = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(n);
/** Visits a year on an agreement: quarters that have at least one service (4 when unknown). */
const visitsPerYear = (schedule: any) => {
  const quarters = new Set<number>();
  for (const [key, value] of Object.entries(schedule || {}))
    if (key !== "_labels" && Array.isArray(value)) value.forEach((q) => quarters.add(Number(q)));
  return quarters.size || 4;
};
const day = (d: string) =>
    new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
  clock = (d: string) =>
    new Date(d).toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    });
export default function AdminDashboard({
  organizationId,
  navigate,
  programName = "Service Plan",
  features = DEFAULT_FEATURES,
}: {
  organizationId: string;
  navigate: (s: string) => void;
  programName?: string;
  companyName?: string;
  features?: BusinessFeatures;
}) {
  const plans = features.plans,
    oneTime = features.oneTime;
  const [members, setMembers] = useState<any[]>([]),
    [visits, setVisits] = useState<any[]>([]),
    [touchups, setTouchups] = useState<any[]>([]),
    [messages, setMessages] = useState<any[]>([]),
    [agreements, setAgreements] = useState<any[]>([]),
    [billing, setBilling] = useState<any[]>([]),
    [sales, setSales] = useState<{ estimates: any[]; jobs: any[]; invoices: any[] }>({ estimates: [], jobs: [], invoices: [] }),
    [loading, setLoading] = useState(true);
  const load = async () => {
    // One-time work. Errors (e.g. tables not created yet) just mean no cards.
    const salesLoad = oneTime
      ? Promise.all([
          fetchAll(() => db.from("estimates").select("id,number,title,status,options,tax_rate,chosen_total,valid_until,sent_at,members(first_name,last_name)").eq("organization_id", organizationId).order("id")),
          // Jobs have no number column (asking for one failed the whole query).
          fetchAll(() =>
            db
              .from("jobs")
              .select("id,title,status,scheduled_start,completed_at,total,member_id,members(first_name,last_name),properties(address_line1,city),invoices(id,status)")
              .eq("organization_id", organizationId)
              .order("scheduled_start")
              .order("id"),
          ),
          fetchAll(() => db.from("invoices").select("id,number,status,total,amount_paid,due_date,paid_at,member_id,members(first_name,last_name)").eq("organization_id", organizationId).order("id")),
        ])
      : Promise.resolve(null);
    const [m, v, t, msg, ag] = await Promise.all([
      fetchAll(() =>
        db
          .from("members")
          .select("*,properties(*),memberships(*)")
          .eq("organization_id", organizationId)
          .order("id"),
      ),
      fetchAll(() =>
        db
          .from("visits")
          .select(
            "*,members!inner(first_name,last_name,organization_id),properties(address_line1,city),visit_services!visit_services_visit_id_fkey(service_name,sort_order)",
          )
          .eq("members.organization_id", organizationId)
          .order("scheduled_start")
          .order("id"),
      ),
      fetchAll(() =>
        db
          .from("touchup_requests")
          .select(
            "*,members!inner(first_name,last_name,organization_id),properties(address_line1)",
          )
          .eq("members.organization_id", organizationId)
          .order("created_at", { ascending: false })
          .order("id"),
      ),
      db
        .from("messages")
        .select("*,members!inner(first_name,last_name,organization_id)")
        .eq("members.organization_id", organizationId)
        .eq("channel", "portal")
        .eq("sender_type", "member")
        .is("read_at", null)
        .order("created_at", { ascending: false }),
      db
        .from("service_agreements")
        .select(
          "id,member_id,status,recurring_amount,billing_frequency,sent_at,accepted_at,service_schedule,members!inner(organization_id,status)",
        )
        .eq("members.organization_id", organizationId),
    ]);
    // Saved-card plan billing (empty until the company turns on card payments).
    const b = await db
      .from("agreement_billing")
      .select("agreement_id,member_id,status,recurring_amount,billing_frequency,next_payment_on,card_brand,card_last4,card_exp,members(first_name,last_name)")
      .eq("organization_id", organizationId);
    setBilling(b.error ? [] : b.data || []);
    const s = await salesLoad;
    if (s) setSales({ estimates: s[0].data || [], jobs: s[1].data || [], invoices: s[2].data || [] });
    setAgreements(ag.data || []);
    // One-time customers (no plan) are not members.
    setMembers(primaryFirst(m.data || []).filter((x: any) => x.customer_type !== "one_time"));
    setVisits(v.data || []);
    setTouchups(t.data || []);
    setMessages(msg.data || []);
    setLoading(false);
  };
  useScheduleChanged(() => void load());
  useEffect(() => {
    void load();
    const c = db
        .channel("ops-dashboard")
        .on(
          "postgres_changes",
          { event: "*", schema: "public" },
          () => void load(),
        )
        .subscribe(),
      timer = setInterval(() => void load(), 30000);
    return () => {
      clearInterval(timer);
      void db.removeChannel(c);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId, oneTime]);
  const now = new Date(),
    todayKey = now.toLocaleDateString("en-CA", {
      timeZone: companyTimeZone(),
    }),
    visitDay = (v: any) =>
      v.scheduled_start
        ? new Date(v.scheduled_start).toLocaleDateString("en-CA", {
            timeZone: companyTimeZone(),
          })
        : "",
    hour = Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: companyTimeZone(),
        hour: "numeric",
        hourCycle: "h23",
      }).format(now),
    ),
    greeting =
      hour < 12
        ? "Good morning"
        : hour < 17
          ? "Good afternoon"
          : "Good evening",
    today = visits.filter(
      (v) =>
        visitDay(v) === todayKey &&
        !["completed", "cancelled"].includes(v.status),
    ),
    overdue = visits.filter(
      (v) =>
        v.scheduled_start &&
        visitDay(v) < todayKey &&
        !["completed", "cancelled"].includes(v.status),
    ),
    upcoming = visits
      .filter(
        (v) =>
          v.scheduled_start &&
          new Date(v.scheduled_start) > new Date() &&
          !["completed", "cancelled"].includes(v.status),
      )
      .slice(0, 6),
    open = touchups.filter(
      (t) => !["completed", "declined"].includes(t.status),
    ),
    monthStart = `${todayKey.slice(0, 7)}`,
    awaiting = agreements.filter((a) => ["sent", "viewed"].includes(a.status)),
    accepted = agreements.filter((a) => a.status === "accepted"),
    acceptedThisMonth = accepted.filter((a) =>
      String(a.accepted_at || "").startsWith(monthStart),
    ).length,
    // Same rule as the CEO dashboard: paused or cancelled members don't pay.
    mrr = accepted.filter((a: any) => !["cancelled", "paused"].includes(a.members?.status)).reduce(
      (sum, a) =>
        sum +
        Number(a.recurring_amount || 0) *
          (a.billing_frequency === "quarterly"
            ? 1 / 3
            : a.billing_frequency === "semiannual"
              ? 1 / 6
              : a.billing_frequency === "annual"
              ? 1 / 12
              : 1),
      0,
    ),
    completedThisMonth = visits.filter(
      (v) =>
        v.status === "completed" &&
        String(v.completed_at || v.scheduled_start || "").startsWith(
          monthStart,
        ),
    ).length,
    needsHealth = members.filter((m) => !m.properties?.[0]?.home_health),
    signed = new Set(
      agreements.filter((a) => a.status === "accepted").map((a) => a.member_id),
    ),
    // A plan gap only counts once the member has signed: before that they
    // have no visits on purpose.
    active = members.filter(
      (m) =>
        signed.has(m.id) &&
        m.memberships?.some((x: any) => x.status === "active"),
    ),
    gaps = useMemo(
      () =>
        active
          .map((m) => ({
            member: m,
            // Plans can have 1-4 visits a year: one per quarter that has services.
            missing: Array.from({ length: visitsPerYear(agreements.find((a) => a.status === "accepted" && a.member_id === m.id)?.service_schedule) }, (_, i) => i + 1).filter(
              (q) =>
                !visits.some((v) => v.member_id === m.id && v.quarter === q),
            ),
          }))
          .filter((x) => x.missing.length),
      [active, visits, agreements],
    ),
    one = oneTimeStats(sales, todayKey, visitDay),
    charges = upcomingCharges(billing, todayKey, 30),
    next7 = sumAmount(within(charges, todayKey, 7)),
    next30 = sumAmount(charges),
    failedPayments = pastDue(billing),
    // Today's route and upcoming list mix plan visits and one-time jobs.
    route = [
      ...(plans ? today.map((v) => ({ kind: "visit" as const, row: v })) : []),
      ...one.jobsToday.map((j) => ({ kind: "job" as const, row: j })),
    ].sort((a, b) => String(a.row.scheduled_start).localeCompare(String(b.row.scheduled_start))),
    missedCount = (plans ? overdue.length : 0) + one.missedJobs.length,
    soon = [
      ...(plans ? upcoming.map((v) => ({ kind: "visit" as const, row: v })) : []),
      ...sales.jobs
        .filter((j) => j.scheduled_start && new Date(j.scheduled_start) > new Date() && !["completed", "cancelled", "unscheduled"].includes(j.status))
        .map((j) => ({ kind: "job" as const, row: j })),
    ]
      .sort((a, b) => String(a.row.scheduled_start).localeCompare(String(b.row.scheduled_start)))
      .slice(0, 6);
  if (loading)
    return (
      <div className="admin-dashboard-loading">
        Loading {programName} operations…
      </div>
    );
  const name = (x?: { first_name?: string; last_name?: string }) =>
    `${x?.first_name || ""} ${x?.last_name || ""}`.trim() || "Member";
  const attentionCount =
    missedCount +
    failedPayments.length +
    (plans ? open.length + gaps.length : 0) +
    (oneTime ? one.overdue.length + one.toInvoice.length + one.unscheduledJobs.length : 0);
  const attention = missedCount + (plans ? open.length : 0) + (oneTime ? one.overdue.length : 0);
  const stopWord = plans && !oneTime ? "visit" : oneTime && !plans ? "job" : "stop";
  const summary = [
    `${route.length} ${route.length === 1 ? stopWord : `${stopWord}s`} on today's route`,
    attention
      ? `${attention} ${attention === 1 ? "thing needs" : "things need"} you`
      : "nothing overdue",
  ].join(" · ");
  return (
    <section className="admin-page ops-dashboard ds-dashboard">
      <header className="ds-page-head">
        <div>
          <h1>{greeting}</h1>
          <p>
            {now.toLocaleDateString("en-US", {
              timeZone: companyTimeZone(),
              weekday: "long",
              month: "long",
              day: "numeric",
            })}{" "}
            · {summary}
          </p>
        </div>
      </header>
      <div className="ds-kpis">
        <Kpi
          icon="today"
          label={plans && !oneTime ? "Today's visits" : oneTime && !plans ? "Today's jobs" : "Today's stops"}
          value={route.length}
          copy={route.length ? "On today's route" : "Nothing scheduled"}
          click={() => navigate("Today")}
        />
        <Kpi
          icon="alert"
          label={plans && !oneTime ? "Missed visits" : "Missed"}
          value={missedCount}
          copy={missedCount ? "Need rescheduling" : "All caught up"}
          tone={missedCount ? "bad" : "ok"}
          click={() => navigate("Schedule")}
        />
        {plans && (
          <Kpi
            icon="wrench"
            label="Open touch-ups"
            value={open.length}
            copy={`${open.filter((x) => x.status === "received").length} new`}
            click={() => navigate("Operations")}
          />
        )}
        {(plans || billing.length > 0) && (
          <Kpi
            icon="money"
            label="Coming in (7 days)"
            value={money(next7)}
            copy={
              failedPayments.length
                ? `${failedPayments.length} failed payment${failedPayments.length === 1 ? "" : "s"}`
                : billing.length
                  ? `${money(next30)} in the next 30 days`
                  : "No saved cards yet"
            }
            tone={failedPayments.length ? "bad" : undefined}
            click={() => navigate("Upcoming Payments")}
          />
        )}
        <Kpi
          icon="inbox"
          label="Unread messages"
          value={messages.length}
          copy={messages.length ? "Portal messages to answer" : "Inbox clear"}
          // Portal messages are answered in Touch-ups > Messages (the Inbox is texts).
          click={() => openRecord(navigate, { section: "Operations", tab: "Messages", memberId: messages[0]?.member_id || null })}
        />
        {plans && (
          <>
            <Kpi
              icon="members"
              label="Total members"
              value={members.length}
              copy={`${active.length} active`}
              click={() => navigate("Members")}
            />
            <Kpi
              icon="agreement"
              label="Agreements out"
              value={awaiting.length}
              copy={`${acceptedThisMonth} accepted this month`}
              click={() => navigate("Agreements")}
            />
            <Kpi
              icon="sparkle"
              label="Monthly recurring"
              value={money(mrr)}
              copy={`${money(mrr * 12)} a year`}
              click={() => navigate("Agreements")}
            />
            <Kpi
              icon="check"
              label="Visits done"
              value={completedThisMonth}
              copy="Completed this month"
              click={() => navigate("Visits")}
            />
          </>
        )}
        {oneTime && (
          <>
            <Kpi
              icon="receipt"
              label="One-time revenue"
              value={money(one.revenueMonth)}
              copy="Invoices paid this month"
              click={() => navigate("Invoices")}
            />
            <Kpi
              icon="briefcase"
              label="Jobs done"
              value={one.jobsDoneMonth.length}
              copy={one.averageTicket ? `${money(one.averageTicket)} average job` : "Completed this month"}
              click={() => navigate("Jobs")}
            />
            <Kpi
              icon="clipboard"
              label="Open estimates"
              value={one.openEstimates.length}
              copy={`${money(one.openEstimateValue)} waiting on customers`}
              click={() => navigate("Estimates")}
            />
            <Kpi
              icon="alert"
              label="Unpaid invoices"
              value={money(one.unpaidTotal)}
              copy={one.overdue.length ? `${one.overdue.length} overdue` : `${one.unpaid.length} open`}
              tone={one.overdue.length ? "bad" : undefined}
              click={() => navigate("Invoices")}
            />
            {!plans && (
              <Kpi
                icon="calendar"
                label="Jobs to schedule"
                value={one.unscheduledJobs.length}
                copy={one.toInvoice.length ? `${one.toInvoice.length} done, not billed` : "Approved, no date yet"}
                tone={one.toInvoice.length ? "bad" : undefined}
                click={() => navigate("Jobs")}
              />
            )}
          </>
        )}
      </div>
      <div className="ds-columns">
        <div className="ds-col-main">
          <Panel
            title={`Today's route`}
            badge={`${route.length} ${route.length === 1 ? "stop" : "stops"}`}
            action="Open Today"
            click={() => navigate("Today")}
            empty="Nothing on the route today."
          >
            {route.map(({ kind, row: v }) => (
              <div className="ds-route-row" key={`${kind}-${v.id}`}>
                <div className="ds-route-time">
                  <b>{clock(v.scheduled_start)}</b>
                </div>
                <div className="ds-route-body">
                  <b>
                    {name(v.members)} <span>· {v.title}</span>
                    {kind === "job" && plans && <span className="ds-pill ds-pill-idle ds-route-kind">One-time</span>}
                  </b>
                  <small>
                    {[v.properties?.address_line1, v.properties?.city]
                      .filter(Boolean)
                      .join(", ") || "Property"}
                  </small>
                  {kind === "visit" && !!v.visit_services?.length && (
                    <div className="ds-chips">
                      {[...v.visit_services]
                        .sort(
                          (a: { sort_order?: number }, b: { sort_order?: number }) =>
                            (a.sort_order ?? 0) - (b.sort_order ?? 0),
                        )
                        .slice(0, 4)
                        .map((x: { service_name: string }, i: number) => (
                          <span className="ds-chip" key={i}>
                            {x.service_name}
                          </span>
                        ))}
                    </div>
                  )}
                </div>
                <Status value={v.status} />
              </div>
            ))}
          </Panel>
          <Panel
            title={plans && !oneTime ? "Upcoming visits" : oneTime && !plans ? "Upcoming jobs" : "Coming up"}
            action="Open schedule"
            click={() => navigate("Schedule")}
            empty="Nothing booked yet."
          >
            {soon.map(({ kind, row: v }) => (
              <Row
                key={`${kind}-${v.id}`}
                lead={day(v.scheduled_start)}
                title={name(v.members)}
                copy={kind === "visit" ? `Q${v.quarter} · ${v.title}` : `${plans ? "One-time · " : ""}${v.title}`}
                status={v.status}
                act={["Reschedule", () => openReschedule({ kind, id: v.id })]}
              />
            ))}
          </Panel>
        </div>
        <div className="ds-col-side">
          <Panel
            title="Needs attention"
            empty="Nothing needs you right now."
            count={attentionCount}
          >
            {failedPayments.slice(0, 4).map((b) => (
              <Row
                key={`pay-${b.agreement_id}`}
                tag={["Payment failed", "bad"]}
                title={name(b.members)}
                copy={`${money(Number(b.recurring_amount || 0))} didn't go through`}
                act={["Fix", () => navigate("Upcoming Payments")]}
              />
            ))}
            {one.missedJobs.slice(0, 4).map((j) => (
              <Row
                key={`job-${j.id}`}
                tag={["Missed", "bad"]}
                title={name(j.members)}
                copy={`${j.title} was due ${day(j.scheduled_start)}`}
                act={["Reschedule", () => openReschedule({ kind: "job", id: j.id })]}
              />
            ))}
            {one.overdue.slice(0, 3).map((i) => (
              <Row
                key={`inv-${i.id}`}
                tag={["Overdue", "bad"]}
                title={name(i.members)}
                copy={`Invoice #${i.number ?? ""} was due ${day(`${i.due_date}T12:00:00`)}`}
                act={["Open", () => openRecord(navigate, { section: "Invoices", recordId: i.id })]}
              />
            ))}
            {one.toInvoice.slice(0, 3).map((j) => (
              <Row
                key={`bill-${j.id}`}
                tag={["Bill it", "warn"]}
                title={name(j.members)}
                copy={`${j.title} is done but has no invoice`}
                act={["Open", () => openRecord(navigate, { section: "Jobs", recordId: j.id })]}
              />
            ))}
            {one.unscheduledJobs.slice(0, 3).map((j) => (
              <Row
                key={`unsched-${j.id}`}
                tag={["Needs a date", "warn"]}
                title={name(j.members)}
                copy={j.title}
                act={["Schedule", () => openReschedule({ kind: "job", id: j.id })]}
              />
            ))}
            {plans && overdue.slice(0, 4).map((v) => (
              <Row
                key={v.id}
                tag={["Missed", "bad"]}
                title={name(v.members)}
                copy={`${v.title} was due ${day(v.scheduled_start)}`}
                act={["Reschedule", () => openReschedule({ kind: "visit", id: v.id })]}
              />
            ))}
            {plans && open.slice(0, 4).map((t) => (
              <Row
                key={t.id}
                tag={["Touch-up", "info"]}
                title={t.issue_type || "Touch-up request"}
                copy={`${name(t.members)} · ${t.properties?.address_line1 || "Property"}`}
                act={
                  !t.scheduled_start && ["received", "reviewing", "approved"].includes(t.status)
                    ? ["Schedule", () => openReschedule({ kind: "touchup", id: t.id })]
                    : ["Open", () => openRecord(navigate, { section: "Operations", touchupId: t.id, memberId: t.member_id, tab: "Touch-Ups" })]
                }
              />
            ))}
            {plans && gaps.slice(0, 3).map((x) => (
              <Row
                key={x.member.id}
                tag={["Plan gap", "warn"]}
                title={name(x.member)}
                copy={`Missing ${x.missing.map((q: number) => `Q${q}`).join(", ")} visit`}
                act={["Fix", () => openRecord(navigate, { section: "Members", memberId: x.member.id, tab: "Visits" })]}
              />
            ))}
          </Panel>
          {charges.length > 0 && (
            <Panel
              title="Payments coming in"
              badge={money(next30)}
              action="Open"
              click={() => navigate("Upcoming Payments")}
            >
              {charges.slice(0, 5).map((c) => (
                <div className="up-mini-row" key={c.key}>
                  <span>
                    {name(c.row.members)} <small>· {whenLabel(todayKey, c.date)}</small>
                  </span>
                  <b>{money(c.amount)}</b>
                </div>
              ))}
            </Panel>
          )}
          <Panel
            title="Portal messages"
            action="View all"
            click={() => openRecord(navigate, { section: "Operations", tab: "Messages", memberId: null })}
            empty="No unread messages."
          >
            {messages.slice(0, 4).map((m) => (
              <div
                className="ds-msg-row ds-clickable"
                key={m.id}
                role="button"
                tabIndex={0}
                onClick={() => openRecord(navigate, { section: "Operations", tab: "Messages", memberId: m.member_id })}
                onKeyDown={(e) => e.key === "Enter" && openRecord(navigate, { section: "Operations", tab: "Messages", memberId: m.member_id })}
              >
                <div className="ds-avatar">
                  {(m.members?.first_name?.[0] || "") +
                    (m.members?.last_name?.[0] || "") || "?"}
                </div>
                <div>
                  <b>
                    {name(m.members)}
                    <span>{day(m.created_at)}</span>
                  </b>
                  <small>{m.body}</small>
                </div>
              </div>
            ))}
          </Panel>
          {plans && (
          <Panel
            title="Home health"
            badge={needsHealth.length ? `${needsHealth.length} to do` : undefined}
            action="Open"
            click={() => navigate("Home Health")}
            empty="Every home has an assessment."
          >
            {needsHealth.slice(0, 3).map((m) => (
              <Row
                key={m.id}
                title={name(m)}
                copy={m.properties?.[0]?.address_line1 || "Property missing"}
              />
            ))}
          </Panel>
          )}
        </div>
      </div>
    </section>
  );
}
const STATUS: Record<string, [string, string]> = {
  completed: ["Done", "ok"],
  confirmed: ["Confirmed", "ok"],
  on_the_way: ["On the way", "info"],
  in_progress: ["In progress", "info"],
  scheduled: ["Scheduled", "idle"],
  missed: ["Missed", "bad"],
  cancelled: ["Cancelled", "idle"],
  received: ["New", "warn"],
};
function Status({ value }: { value?: string }) {
  if (!value) return null;
  const [label, tone] = STATUS[value] || [
    value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()),
    "idle",
  ];
  return <span className={`ds-pill ds-pill-${tone}`}>{label}</span>;
}
function Kpi({ icon, label, value, copy, click, tone }: any) {
  return (
    <button className="ds-kpi" onClick={click}>
      <span className="ds-kpi-label">
        <Icon name={icon} size={16} />
        {label}
      </span>
      <b>{value}</b>
      <small className={tone ? `ds-tone-${tone}` : undefined}>{copy}</small>
    </button>
  );
}
function Panel({ title, badge, count, children, action, click, empty }: any) {
  const items = Array.isArray(children)
    ? children.flat().filter(Boolean)
    : children
      ? [children]
      : [];
  return (
    <article className="ds-card ds-panel">
      <div className="ds-panel-head">
        <h2>{title}</h2>
        {badge && <span className="ds-pill ds-pill-brand">{badge}</span>}
        {!badge && !!count && <span className="ds-count">{count}</span>}
        {action && click && (
          <button className="ds-link" onClick={click}>
            {action} <Icon name="chevron" size={14} />
          </button>
        )}
      </div>
      {items.length ? (
        children
      ) : (
        <div className="ds-empty">
          <Icon name="check" size={16} />
          {empty || "Nothing here yet."}
        </div>
      )}
    </article>
  );
}
function Row({ lead, tag, title, copy, status, act }: any) {
  return (
    <div className="ds-row">
      {lead && <span className="ds-row-lead">{lead}</span>}
      {tag && <span className={`ds-pill ds-pill-${tag[1]}`}>{tag[0]}</span>}
      <span className="ds-row-body">
        <b>{title}</b>
        {copy && <small>{copy}</small>}
      </span>
      {status && <Status value={status} />}
      {act && (
        <button className="ds-link" onClick={act[1]}>
          {act[0]}
        </button>
      )}
    </div>
  );
}
