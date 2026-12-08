"use client";
import "./admin-dashboard.css";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
const money = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(n);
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
  companyName = "Your Company",
}: {
  organizationId: string;
  navigate: (s: string) => void;
  programName?: string;
  companyName?: string;
}) {
  const [members, setMembers] = useState<any[]>([]),
    [visits, setVisits] = useState<any[]>([]),
    [touchups, setTouchups] = useState<any[]>([]),
    [messages, setMessages] = useState<any[]>([]),
    [agreements, setAgreements] = useState<any[]>([]),
    [loading, setLoading] = useState(true);
  const load = async () => {
    const [m, v, t, msg, ag] = await Promise.all([
      db
        .from("members")
        .select("*,properties(*),memberships(*)")
        .eq("organization_id", organizationId),
      db
        .from("visits")
        .select(
          "*,members!inner(first_name,last_name,organization_id),properties(address_line1)",
        )
        .eq("members.organization_id", organizationId)
        .order("scheduled_start"),
      db
        .from("touchup_requests")
        .select(
          "*,members!inner(first_name,last_name,organization_id),properties(address_line1)",
        )
        .eq("members.organization_id", organizationId)
        .order("created_at", { ascending: false }),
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
          "id,status,recurring_amount,billing_frequency,sent_at,accepted_at,members!inner(organization_id)",
        )
        .eq("members.organization_id", organizationId),
    ]);
    setAgreements(ag.data || []);
    setMembers(m.data || []);
    setVisits(v.data || []);
    setTouchups(t.data || []);
    setMessages(msg.data || []);
    setLoading(false);
  };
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
  }, [organizationId]);
  const now = new Date(),
    todayKey = now.toLocaleDateString("en-CA", {
      timeZone: "America/New_York",
    }),
    visitDay = (v: any) =>
      v.scheduled_start
        ? new Date(v.scheduled_start).toLocaleDateString("en-CA", {
            timeZone: "America/New_York",
          })
        : "",
    hour = Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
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
    mrr = accepted.reduce(
      (sum, a) =>
        sum +
        Number(a.recurring_amount || 0) *
          (a.billing_frequency === "quarterly"
            ? 1 / 3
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
    active = members.filter((m) =>
      m.memberships?.some((x: any) => x.status === "active"),
    ),
    gaps = useMemo(
      () =>
        active
          .map((m) => ({
            member: m,
            missing: [1, 2, 3, 4].filter(
              (q) =>
                !visits.some((v) => v.member_id === m.id && v.quarter === q),
            ),
          }))
          .filter((x) => x.missing.length),
      [active, visits],
    );
  if (loading)
    return (
      <div className="admin-dashboard-loading">
        Loading {programName} operations…
      </div>
    );
  return (
    <section className="admin-page ops-dashboard">
      <div className="ops-welcome">
        <div>
          <p className="eyebrow">{companyName.toUpperCase()} OPERATIONS</p>
          <h1>
            {greeting}, {programName} team.
          </h1>
          <p>
            {now.toLocaleDateString("en-US", {
              timeZone: "America/New_York",
              weekday: "long",
              month: "long",
              day: "numeric",
              year: "numeric",
            })}{" "}
            · Here’s what needs attention.
          </p>
        </div>
        <button className="primary" onClick={() => navigate("Members")}>
          + Add or manage member
        </button>
      </div>
      <div className="ops-kpis">
        <Kpi
          icon="◷"
          label="TODAY’S VISITS"
          value={today.length}
          copy={today.length ? "On today’s route" : "Nothing scheduled"}
          click={() => navigate("Today")}
        />
        <Kpi
          icon="!"
          label="MISSED VISITS"
          value={overdue.length}
          copy={overdue.length ? "Needs follow-up" : "All caught up"}
          click={() => navigate("Schedule")}
        />
        <Kpi
          icon="✦"
          label="OPEN TOUCH-UPS"
          value={open.length}
          copy={`${open.filter((x) => x.status === "received").length} new`}
          click={() => navigate("Operations")}
        />
        <Kpi
          icon="◌"
          label="UNREAD MESSAGES"
          value={messages.length}
          copy="Portal messages"
          click={() => navigate("Operations")}
        />
      </div>
      <div className="ops-kpis">
        <Kpi
          icon="⚙"
          label="TOTAL MEMBERS"
          value={members.length}
          copy={`${active.length} active`}
          click={() => navigate("Members")}
        />
        <Kpi
          icon="▤"
          label="AGREEMENTS OUT"
          value={awaiting.length}
          copy={`${acceptedThisMonth} accepted this month`}
          click={() => navigate("Agreements")}
        />
        <Kpi
          icon="$"
          label="MONTHLY RECURRING"
          value={money(mrr)}
          copy={`${money(mrr * 12)} a year`}
          click={() => navigate("Agreements")}
        />
        <Kpi
          icon="✓"
          label="VISITS DONE"
          value={completedThisMonth}
          copy="Completed this month"
          click={() => navigate("Visits")}
        />
      </div>
      <div className="ops-grid">
        <Panel
          label="TODAY’S ROUTE"
          title={`Today’s ${programName} visits`}
          count={today.length}
          action="Run today’s jobs"
          click={() => navigate("Today")}
        >
          {today.map((v) => (
            <Row
              key={v.id}
              icon={clock(v.scheduled_start)}
              title={`${v.members?.first_name} ${v.members?.last_name}`}
              copy={`${v.title} · ${v.properties?.address_line1 || "Property"}`}
              status={v.status}
            />
          ))}
        </Panel>
        <Panel
          label="NEEDS FOLLOW-UP"
          title="Missed visits"
          count={overdue.length}
          action="Open calendar"
          click={() => navigate("Schedule")}
        >
          {overdue.slice(0, 6).map((v) => (
            <Row
              key={v.id}
              icon={day(v.scheduled_start)}
              title={`${v.members?.first_name} ${v.members?.last_name}`}
              copy={`Q${v.quarter} ${v.title} · ${v.properties?.address_line1 || "Property"}`}
              status="missed"
            />
          ))}
        </Panel>
        <Panel
          label="UP NEXT"
          title="Upcoming visits"
          count={upcoming.length}
          action="Open calendar"
          click={() => navigate("Schedule")}
        >
          {upcoming.map((v) => (
            <Row
              key={v.id}
              icon={day(v.scheduled_start)}
              title={`${v.members?.first_name} ${v.members?.last_name}`}
              copy={`Q${v.quarter} ${v.title}`}
              status={v.status}
            />
          ))}
        </Panel>
        <Panel
          label="PRIORITY QUEUE"
          title="Open touch-ups"
          count={open.length}
          action="Manage touch-ups"
          click={() => navigate("Operations")}
        >
          {open.slice(0, 6).map((t) => (
            <Row
              key={t.id}
              icon="✦"
              title={t.issue_type}
              copy={`${t.members?.first_name} ${t.members?.last_name} · ${t.properties?.address_line1 || "Property"}`}
              status={t.status}
            />
          ))}
        </Panel>
        <Panel
          label="MEMBER INBOX"
          title="Unread messages"
          count={messages.length}
          action="Open inbox"
          click={() => navigate("Inbox")}
        >
          {messages.slice(0, 6).map((m) => (
            <Row
              key={m.id}
              icon="◌"
              title={`${m.members?.first_name} ${m.members?.last_name}`}
              copy={m.body}
              status={day(m.created_at)}
            />
          ))}
        </Panel>
        <Panel
          label="HOME HEALTH"
          title="Assessments needed"
          count={needsHealth.length}
          action="Open Home Health"
          click={() => navigate("Home Health")}
        >
          {needsHealth.slice(0, 6).map((m) => (
            <Row
              key={m.id}
              icon="♥"
              title={`${m.first_name} ${m.last_name}`}
              copy={m.properties?.[0]?.address_line1 || "Property missing"}
              status="not assessed"
            />
          ))}
        </Panel>
        <Panel
          label={`${programName.toUpperCase()} COVERAGE`}
          title="Missing quarterly visits"
          count={gaps.length}
          action={`Complete ${programName} plans`}
          click={() => navigate("Visits")}
        >
          {gaps.slice(0, 6).map((x) => (
            <Row
              key={x.member.id}
              icon="⌁"
              title={`${x.member.first_name} ${x.member.last_name}`}
              copy={`Missing ${x.missing.map((q: number) => `Q${q}`).join(", ")}`}
              status={`${4 - x.missing.length}/4 created`}
            />
          ))}
        </Panel>
      </div>
    </section>
  );
}
function Kpi({ icon, label, value, copy, click }: any) {
  return (
    <article
      className="ops-clickable-card"
      role="link"
      tabIndex={0}
      onClick={click}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          click();
        }
      }}
    >
      <i>{icon}</i>
      <span>
        <small>{label}</small>
        <b>{value}</b>
        <em>{copy}</em>
      </span>
    </article>
  );
}
function Panel({ label, title, count, children, action, click }: any) {
  return (
    <article
      className={`ops-panel ${click ? "ops-clickable-card" : ""}`}
      role={click ? "link" : undefined}
      tabIndex={click ? 0 : undefined}
      onClick={click}
      onKeyDown={
        click
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                click();
              }
            }
          : undefined
      }
    >
      <div className="ops-head">
        <div>
          <p>{label}</p>
          <h2>{title}</h2>
        </div>
        <span>{count}</span>
      </div>
      {count ? (
        children
      ) : (
        <div className="ops-empty">
          <i>✓</i>
          <b>Nothing needs attention</b>
          <span>This queue is clear.</span>
        </div>
      )}
      {action && (
        <button
          className="ops-panel-action"
          onClick={(event) => {
            event.stopPropagation();
            click();
          }}
        >
          {action} →
        </button>
      )}
    </article>
  );
}
function Row({ icon, title, copy, status }: any) {
  return (
    <div className="ops-row">
      <i>{icon}</i>
      <span>
        <b>{title}</b>
        <small>{copy}</small>
      </span>
      <em>{String(status).replaceAll("_", " ")}</em>
    </div>
  );
}
