"use client";
import "./live-member-portal.css";
import "./premium-member.css";
import "./member-health-premium.css";
import "./member-mobile-nav.css";
import "./member-portal-clean.css";
import "./member-apple.css";
import "./member-admin-parity.css";
import "./member-inbox.css";
import "./dashboard-card-links.css";
import MemberAgreements from "./member-agreements";
import { FALLBACK_BRAND, initials, type TenantBrand } from "./tenant-brand";
import "./rewards-polish.css";
import { memberRewards as mergeMemberRewards } from "./reward-defaults";
import "./photo-sections.css";
import "./service-plan-custom.css";
import MemberPhotos from "./member-photos";
import MemberServiceApprovals from "./member-service-approvals";
import ServiceMovementHistory from "./service-movement-history";
import { formatCareDateTime } from "./local-date-time-input";
import { useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase as db } from "./supabase";
const NAV = [
  ["Dashboard", "⌂"],
  ["Visits", "⌁"],
  ["Photos", "▧"],
  ["Touch-Ups", "✦"],
  ["My Home", "◇"],
  ["Agreements", "▤"],
  ["Inbox", "◌"],
  ["Rewards", "☆"],
  ["Settings", "●"],
];
const MEMBER_PAGES = new Set(NAV.map(([page]) => page));
const STATUS_ORDER = [
  "scheduled",
  "confirmed",
  "on_the_way",
  "in_progress",
  "completed",
];
const fmt = (d?: string | null, options?: Intl.DateTimeFormatOptions) =>
  d
    ? formatCareDateTime(
        d,
        options || { month: "short", day: "numeric", year: "numeric" },
      )
    : "Not scheduled";
const careDay = (value: string | Date) =>
  new Date(value).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const visitStatus = (visit: any) =>
  visit?.scheduled_start &&
  careDay(visit.scheduled_start) < careDay(new Date()) &&
  !["completed", "cancelled", "in_progress", "on_the_way"].includes(
    visit?.status,
  )
    ? "missed"
    : !visit?.scheduled_start &&
        ["scheduled", "confirmed", "on_the_way", "in_progress"].includes(
          visit?.status,
        )
      ? "not scheduled"
      : String(visit?.status || "pending").replaceAll("_", " ");
const greeting = () => {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "numeric",
      hourCycle: "h23",
    }).format(new Date()),
  );
  return hour < 12
    ? "Good morning"
    : hour < 17
      ? "Good afternoon"
      : "Good evening";
};
export default function LiveMemberPortal({
  brand = FALLBACK_BRAND,
  member,
  session,
  onMemberChange,
  signOut,
}: {
  brand?: TenantBrand;
  member: any;
  session: Session;
  onMemberChange: (m: any) => void;
  signOut: () => void;
}) {
  const memberPageKey = `rewash:member-page:${member.id}`;
  const linkedAgreementId =
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("agreement");
  const [page, setPage] = useState(() => {
      if (typeof window === "undefined") return "Dashboard";
      if (
        new URLSearchParams(window.location.search).get("open") === "agreements"
      )
        return "Agreements";
      const saved = sessionStorage.getItem(memberPageKey);
      return saved && MEMBER_PAGES.has(saved) ? saved : "Dashboard";
    }),
    [pageHistory, setPageHistory] = useState<string[]>([]),
    [visits, setVisits] = useState<any[]>([]),
    [touchups, setTouchups] = useState<any[]>([]),
    [photos, setPhotos] = useState<any[]>([]),
    [messages, setMessages] = useState<any[]>([]),
    [notifications, setNotifications] = useState<any[]>([]),
    [referrals, setReferrals] = useState<any[]>([]),
    [health, setHealth] = useState<any[]>([]),
    [memberRewards, setMemberRewards] = useState<string[]>([]),
    [loading, setLoading] = useState(true),
    [selected, setSelected] = useState<any>(null),
    [toast, setToast] = useState(""),
    [menu, setMenu] = useState(false),
    [panels, setPanels] = useState({ messages: false, notices: false }),
    [planActive, setPlanActive] = useState(false);
  const property = member.properties?.[0],
    membership = member.memberships?.[0];
  useEffect(() => {
    sessionStorage.setItem(memberPageKey, page);
  }, [memberPageKey, page]);
  const load = async () => {
    const [current, agreements, v, t, p, m, n, r, h, template] =
      await Promise.all([
        db
          .from("members")
          .select("*,properties(*),memberships(*)")
          .eq("id", member.id)
          .single(),
        db
          .from("service_agreements")
          .select("id,status")
          .eq("member_id", member.id),
        // Server blanks unpublished notes and checklists (see
        // supabase/migrations/20261208180000_member_visibility_rules.sql).
        db.rpc("care_member_visits", { p_member_id: member.id }),
        db
          .from("touchup_requests")
          .select("*")
          .eq("member_id", member.id)
          .order("created_at", { ascending: false }),
        db
          .from("photos")
          .select("*")
          .eq("member_id", member.id)
          .order("created_at", { ascending: false }),
        db
          .from("messages")
          .select("*")
          .eq("member_id", member.id)
          .order("created_at"),
        db
          .from("notifications")
          .select("*")
          .eq("member_id", member.id)
          .order("created_at", { ascending: false }),
        db
          .from("referrals")
          .select("*")
          .eq("member_id", member.id)
          .order("created_at", { ascending: false }),
        db
          .from("home_health_items")
          .select("*")
          .eq("property_id", property?.id || "")
          .order("sort_order"),
        db
          .from("organization_templates")
          .select("rewards")
          .eq("organization_id", member.organization_id)
          .maybeSingle(),
      ]);
    const failed = [current, agreements, v, t, p, m, n, r, h, template].some(
      (x) => x.error,
    );
    if (failed) {
      show("Some records could not be refreshed. Please try again.");
      setLoading(false);
      return;
    }
    const hasAcceptedAgreement = (agreements.data || []).some(
        (agreement: any) => agreement.status === "accepted",
      ),
      rawVisits: any[] = hasAcceptedAgreement
        ? Array.isArray(v.data)
          ? v.data
          : []
        : [],
      visitRows = rawVisits.map((x) =>
        x.report_published_at
          ? x
          : {
              ...x,
              technician_note: null,
              recommendation_title: null,
              recommendation_note: null,
              visit_services: (x.visit_services || []).map((s: any) => ({
                ...s,
                completed: false,
              })),
            },
      ),
      touchRows = hasAcceptedAgreement ? t.data || [] : [],
      publishedVisits = new Set(
        rawVisits.filter((x) => x.report_published_at).map((x) => x.id),
      ),
      publishedTouches = new Set(
        touchRows
          .filter((x) => x.report_published_at || x.status === "completed")
          .map((x) => x.id),
      );
    if (current.data) onMemberChange(current.data);
    setPlanActive(hasAcceptedAgreement);
    setVisits(visitRows);
    setSelected((openVisit: any) =>
      openVisit
        ? visitRows.find((visit: any) => visit.id === openVisit.id) || null
        : null,
    );
    setTouchups(touchRows);
    setPhotos(
      (hasAcceptedAgreement ? p.data || [] : []).filter(
        (x) =>
          (x.visit_id && publishedVisits.has(x.visit_id)) ||
          (x.touchup_id && publishedTouches.has(x.touchup_id)),
      ),
    );
    setMessages(m.data || []);
    setNotifications(n.data || []);
    setReferrals(r.data || []);
    setHealth(h.data || []);
    setMemberRewards(mergeMemberRewards(template.data?.rewards));
    setLoading(false);
  };
  useEffect(() => {
    void load();
    const channel = db
      .channel(`member-${member.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "members",
          filter: `id=eq.${member.id}`,
        },
        () => void load(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "properties",
          filter: `member_id=eq.${member.id}`,
        },
        () => void load(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "visits",
          filter: `member_id=eq.${member.id}`,
        },
        () => void load(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "organization_templates",
          filter: `organization_id=eq.${member.organization_id}`,
        },
        () => void load(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "visit_services",
        },
        () => void load(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "touchup_requests",
          filter: `member_id=eq.${member.id}`,
        },
        () => void load(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "photos",
          filter: `member_id=eq.${member.id}`,
        },
        () => void load(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "messages",
          filter: `member_id=eq.${member.id}`,
        },
        () => void load(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: `member_id=eq.${member.id}`,
        },
        () => void load(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "referrals",
          filter: `member_id=eq.${member.id}`,
        },
        () => void load(),
      )
      .subscribe();
    const timer = setInterval(() => void load(), 30000);
    return () => {
      clearInterval(timer);
      void db.removeChannel(channel);
    };
  }, [member.id]);
  const show = (s: string) => {
      setToast(s);
      setTimeout(() => setToast(""), 2500);
    },
    go = (p: string) => {
      if (p === "Dashboard") setPageHistory([]);
      else if (p !== page) setPageHistory((items) => [...items, page]);
      setPage(p);
      setSelected(null);
      setMenu(false);
      setPanels({ messages: false, notices: false });
      window.scrollTo(0, 0);
    },
    goBack = () => {
      const previous = pageHistory.at(-1) || "Dashboard";
      setPageHistory((items) => items.slice(0, -1));
      setPage(previous);
      setSelected(null);
      setMenu(false);
      setPanels({ messages: false, notices: false });
      window.scrollTo(0, 0);
    };
  const upcoming = useMemo(
    () =>
      visits
        .filter(
          (v) =>
            v.scheduled_start && !["completed", "cancelled"].includes(v.status),
        )
        .sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start))[0],
    [visits],
  );
  const realVisits = visits,
    realTouches = touchups,
    completed = realVisits.filter((v) => v.status === "completed").length,
    unread = notifications.filter((n) => !n.read_at).length,
    openTouches = realTouches.filter(
      (t) => !["completed", "declined"].includes(t.status),
    ).length;
  if (loading) return <Loading brand={brand} />;
  return (
    <main className="live-shell">
      {menu && (
        <button
          className="member-menu-backdrop"
          aria-label="Close member navigation"
          onClick={() => setMenu(false)}
        />
      )}
      <aside className={`live-side ${menu ? "mobile-open" : ""}`}>
        <div className="member-mobile-menu-head">
          <span>
            <small>YOUR ACCOUNT</small>
            <b>Member portal</b>
          </span>
          <button aria-label="Close menu" onClick={() => setMenu(false)}>
            ×
          </button>
        </div>
        <div className="member-platform">
          <b>ReWash</b>
          <span>CLUB</span>
        </div>
        <div className="live-brand">
          {brand.logo_url ? (
            <img src={brand.logo_url} alt={brand.name} />
          ) : (
            <div className="avatar">{initials(brand.name)}</div>
          )}
          <span>
            <b>{brand.program_name}</b>
            <small>MEMBER PORTAL</small>
          </span>
        </div>
        <p className="member-nav-label">EXPLORE</p>
        <nav aria-label="Member portal sections">
          {NAV.map(([p, i]) => (
            <button
              key={p}
              className={page === p ? "active" : ""}
              onClick={() => go(p)}
            >
              <i aria-hidden="true">{i}</i>
              <span>{p}</span>
              {p === "Touch-Ups" && openTouches > 0 ? (
                <em>{openTouches}</em>
              ) : null}
            </button>
          ))}
        </nav>
        <p className="member-nav-label member-support-label">SUPPORT</p>
        <button
          className="live-concierge"
          onClick={() => setPanels({ ...panels, messages: true })}
        >
          ◌{" "}
          <span>
            <b>{brand.program_name} Concierge</b>
            <small>Message your {brand.program_name} team</small>
          </span>
        </button>
        <div className="live-user">
          <span>
            {member.first_name[0]}
            {member.last_name[0]}
          </span>
          <div>
            <b>
              {member.first_name} {member.last_name}
            </b>
            <small>Member #{member.member_number}</small>
          </div>
        </div>
        <button className="member-drawer-signout" onClick={signOut}>
          <i>↪</i>
          <span>
            <b>Sign out</b>
            <small>Securely end this session</small>
          </span>
        </button>
      </aside>
      <section className="live-main">
        <header>
          <button
            className="member-menu-button"
            aria-label="Open member navigation"
            aria-expanded={menu}
            onClick={() => setMenu(true)}
          >
            ☰
          </button>
          <div className="live-mobile-brand">
            {brand.logo_url ? (
              <img src={brand.logo_url} alt={brand.name} />
            ) : (
              <span className="avatar">{initials(brand.name)}</span>
            )}
            <b>{brand.program_name}</b>
          </div>
          <div className="live-header-actions">
            <button
              className="live-header-action"
              onClick={() => setPanels({ ...panels, notices: true })}
            >
              <i aria-hidden="true">♢</i>
              <b>Notifications</b>
              {unread > 0 && <em>{unread}</em>}
            </button>
            <button
              className="live-header-action live-profile-action"
              onClick={() => go("Settings")}
            >
              <span>
                {member.first_name[0]}
                {member.last_name[0]}
              </span>
              <b>Settings</b>
            </button>
          </div>
        </header>
        <div className="live-page">
          {page !== "Dashboard" && !selected && (
            <div className="admin-page-navigation member-page-navigation">
              <button className="admin-back-button" onClick={goBack}>
                ← <span>Back</span>
              </button>
              <span>{page}</span>
            </div>
          )}
          {page === "Dashboard" && (
            <Dashboard
              member={member}
              visits={visits}
              upcoming={upcoming}
              completed={completed}
              touches={openTouches}
              referrals={referrals}
              brand={brand}
              planActive={planActive}
              go={go}
              openVisit={(v: any) => {
                if (page !== "Visits")
                  setPageHistory((items) => [...items, page]);
                setSelected(v);
                setPage("Visits");
                window.scrollTo(0, 0);
              }}
            />
          )}
          {page === "Visits" && (
            <Visits
              memberId={member.id}
              visits={visits}
              selected={selected}
              setSelected={setSelected}
              property={property}
              go={go}
            />
          )}{" "}
          {page === "Photos" && <Photos photos={photos} />}{" "}
          {page === "Touch-Ups" && (
            <TouchUps
              member={member}
              requests={touchups}
              reload={load}
              show={show}
            />
          )}{" "}
          {page === "My Home" && (
            <Home member={member} visits={visits} touches={touchups} go={go} />
          )}{" "}
          {page === "Agreements" && (
            <MemberAgreements
              brand={brand}
              member={member}
              show={show}
              onAccepted={load}
              initialAgreementId={linkedAgreementId}
            />
          )}{" "}
          {page === "Inbox" && (
            <MemberInbox
              member={member}
              items={messages}
              reload={load}
              show={show}
            />
          )}{" "}
          {page === "Rewards" && (
            <Rewards
              brand={brand}
              member={member}
              referrals={referrals}
              rewards={memberRewards}
              show={show}
            />
          )}{" "}
          {page === "Settings" && (
            <Profile
              member={member}
              onChange={onMemberChange}
              show={show}
              signOut={signOut}
            />
          )}
        </div>
      </section>
      {panels.notices && (
        <Notices
          items={notifications}
          close={() => setPanels({ ...panels, notices: false })}
          reload={load}
        />
      )}{" "}
      {panels.messages && (
        <Messages
          member={member}
          session={session}
          items={messages}
          close={() => setPanels({ ...panels, messages: false })}
          reload={load}
          show={show}
        />
      )}{" "}
      {toast && <div className="live-toast">✓ {toast}</div>}
    </main>
  );
}
function Loading({ brand = FALLBACK_BRAND }: { brand?: TenantBrand }) {
  return (
    <div className="portal-loading">
      {brand.logo_url ? (
        <img src={brand.logo_url} alt={brand.name} />
      ) : (
        <div className="avatar">{initials(brand.name)}</div>
      )}
      <span />
      <p>Loading your {brand.program_name} records…</p>
    </div>
  );
}
function Title({
  eyebrow,
  title,
  copy,
}: {
  eyebrow: string;
  title: string;
  copy: string;
}) {
  return (
    <div className="live-title">
      <p>{eyebrow}</p>
      <h1>{title}</h1>
      <span>{copy}</span>
    </div>
  );
}
function Empty({
  icon,
  title,
  copy,
}: {
  icon: string;
  title: string;
  copy: string;
}) {
  return (
    <div className="live-empty">
      <i>{icon}</i>
      <h3>{title}</h3>
      <p>{copy}</p>
    </div>
  );
}
function Dashboard({
  member,
  visits,
  upcoming,
  completed,
  touches,
  referrals,
  brand,
  planActive,
  go,
  openVisit,
}: any) {
  const activate = (event: React.KeyboardEvent, action: () => void) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      action();
    }
  };
  const property = member.properties?.[0],
    membership = member.memberships?.[0],
    services = upcoming?.visit_services || [],
    realVisitCount = visits.length,
    displayedYear =
      upcoming?.service_year ||
      Math.max(1, ...visits.map((visit: any) => visit.service_year || 1));
  return (
    <>
      <div className="live-welcome">
        <Title
          eyebrow={formatCareDateTime(new Date().toISOString(), {
            weekday: "long",
            month: "long",
            day: "numeric",
          }).toUpperCase()}
          title={`${greeting()}, ${member.first_name}`}
          copy={
            planActive
              ? `Your home is protected by ${brand.program_name}.`
              : "Explore your portal while your service agreement is being prepared. Visits and benefits unlock after acceptance."
          }
        />
        <b>{planActive ? "✓ PLAN ACTIVE" : "AGREEMENT PENDING"}</b>
      </div>
      <div className="live-hero">
        {upcoming ? (
          <article
            className="live-next live-dashboard-link"
            role="link"
            tabIndex={0}
            onClick={() => openVisit(upcoming)}
            onKeyDown={(event) => activate(event, () => openVisit(upcoming))}
          >
            <p>
              YEAR {upcoming.service_year || 1} · VISIT {upcoming.quarter} ·{" "}
              {visitStatus(upcoming) === "missed"
                ? "NEEDS ATTENTION"
                : "NEXT VISIT"}
            </p>
            <h2>{upcoming.title}</h2>
            <h3>
              {fmt(upcoming.scheduled_start, {
                weekday: "long",
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </h3>
            <span>{visitStatus(upcoming).toUpperCase()}</span>
            <div>
              {services.map((s: any) => (
                <small key={s.id}>
                  {s.approval_status === "pending" ? "◷ Pending approval" : "✓"}{" "}
                  {s.service_name}
                </small>
              ))}
            </div>
            <button
              onClick={(event) => {
                event.stopPropagation();
                openVisit(upcoming);
              }}
            >
              View visit →
            </button>
          </article>
        ) : (
          <Empty
            icon="⌁"
            title="No visit scheduled"
            copy={
              planActive
                ? `Your ${brand.program_name} team will add your next visit here.`
                : "No service visits will appear until your agreement is accepted."
            }
          />
        )}
        <article
          className="live-member-card live-dashboard-link"
          role="link"
          tabIndex={0}
          onClick={() => go("Settings")}
          onKeyDown={(event) => activate(event, () => go("Settings"))}
        >
          {brand.logo_url ? (
            <img src={brand.logo_url} alt={brand.name} />
          ) : (
            <div className="avatar">{initials(brand.name)}</div>
          )}
          <small>{brand.program_name.toUpperCase()} MEMBER</small>
          <h2>
            {member.first_name} {member.last_name}
          </h2>
          <div>
            <span>#{member.member_number}</span>
            <span>{membership?.plan_name || brand.program_name}</span>
          </div>
        </article>
      </div>
      <MemberServiceApprovals
        memberId={member.id}
        programName={brand.program_name}
      />
      <div className="live-kpis">
        <article
          className="live-dashboard-link"
          role="link"
          tabIndex={0}
          onClick={() => go("Visits")}
          onKeyDown={(event) => activate(event, () => go("Visits"))}
        >
          <small>VISITS COMPLETE</small>
          <b>{completed}</b>
          <span>of {realVisitCount} recorded</span>
        </article>
        <article
          className="live-dashboard-link"
          role="link"
          tabIndex={0}
          onClick={() => go("My Home")}
          onKeyDown={(event) => activate(event, () => go("My Home"))}
        >
          <small>HOME HEALTH</small>
          <b>{property?.home_health ?? "—"}</b>
          <span>{property?.home_health ? "out of 100" : "Not assessed"}</span>
        </article>
        <article
          className="live-dashboard-link"
          role="link"
          tabIndex={0}
          onClick={() => go("Touch-Ups")}
          onKeyDown={(event) => activate(event, () => go("Touch-Ups"))}
        >
          <small>OPEN TOUCH-UPS</small>
          <b>{touches}</b>
          <button
            onClick={(event) => {
              event.stopPropagation();
              go("Touch-Ups");
            }}
          >
            View requests →
          </button>
        </article>
        <article
          className="live-dashboard-link"
          role="link"
          tabIndex={0}
          onClick={() => go("Rewards")}
          onKeyDown={(event) => activate(event, () => go("Rewards"))}
        >
          <small>FREE MONTHS</small>
          <b>{membership?.free_months_earned || 0}</b>
          <button
            onClick={(event) => {
              event.stopPropagation();
              go("Rewards");
            }}
          >
            {referrals.length} referrals →
          </button>
        </article>
      </div>
      <section className="portal-quick-actions" aria-label="Member shortcuts">
        <button onClick={() => go("Visits")}>
          <i>⌁</i>
          <span>
            <b>Visits</b>
            <small>Schedule & reports</small>
          </span>
          <strong>→</strong>
        </button>
        <button onClick={() => go("Touch-Ups")}>
          <i>✦</i>
          <span>
            <b>Request a touch-up</b>
            <small>One benefit each month</small>
          </span>
          <strong>→</strong>
        </button>
        <button onClick={() => go("Photos")}>
          <i>▧</i>
          <span>
            <b>Service photos</b>
            <small>Before & after records</small>
          </span>
          <strong>→</strong>
        </button>
        <button onClick={() => go("Agreements")}>
          <i>▤</i>
          <span>
            <b>Agreement</b>
            <small>Review your plan</small>
          </span>
          <strong>→</strong>
        </button>
      </section>
      <section className="live-card">
        <div className="live-card-head">
          <div>
            <p>YOUR PLAN</p>
            <h2>Service visit history</h2>
          </div>
          <button onClick={() => go("Visits")}>View all →</button>
        </div>
        <div className="live-quarter-grid">
          {[1, 2, 3, 4].map((q) => {
            const v = visits.find(
              (x: any) =>
                (x.service_year || 1) === displayedYear && x.quarter === q,
            );
            return (
              <article
                key={q}
                className="live-dashboard-link"
                role="link"
                tabIndex={0}
                onClick={() => (v ? openVisit(v) : go("Visits"))}
                onKeyDown={(event) =>
                  activate(event, () => (v ? openVisit(v) : go("Visits")))
                }
              >
                <b>Visit {q}</b>
                <span>
                  {v?.title || (planActive ? "Not created" : "Locked")}
                </span>
                <em>
                  {v
                    ? visitStatus(v)
                    : planActive
                      ? "Pending"
                      : "Agreement pending"}
                </em>
                <small>
                  {v
                    ? fmt(v.scheduled_start)
                    : planActive
                      ? `Your ${brand.program_name} team will schedule this visit.`
                      : "Available after agreement acceptance."}
                </small>
              </article>
            );
          })}
        </div>
      </section>
    </>
  );
}
function Visits({
  memberId,
  visits,
  selected,
  setSelected,
  property,
  go,
}: any) {
  if (selected)
    return (
      <section>
        <button className="member-page-back" onClick={() => setSelected(null)}>
          <i>←</i>
          <span>All visits</span>
        </button>
        <article className="live-report">
          <p>
            YEAR {selected.service_year || 1} · VISIT {selected.quarter}
          </p>
          <h1>{selected.title}</h1>
          <div className="live-report-meta">
            <span>
              <small>STATUS</small>
              <b>{visitStatus(selected)}</b>
            </span>
            <span>
              <small>DATE</small>
              <b>{fmt(selected.scheduled_start)}</b>
            </span>
            <span>
              <small>TECHNICIAN</small>
              <b>{selected.technician_name || "Not assigned"}</b>
            </span>
            <span>
              <small>PROPERTY</small>
              <b>{property?.address_line1 || "Your property"}</b>
            </span>
          </div>
        </article>
        {selected.preparation_instructions &&
          !["completed", "cancelled"].includes(selected.status) && (
            <article className="live-card">
              <p>BEFORE YOUR VISIT</p>
              <h2>How to prepare</h2>
              <span>{selected.preparation_instructions}</span>
            </article>
          )}
        <div className="live-two">
          <article className="live-card">
            <p>SERVICE CHECKLIST</p>
            <h2>
              {selected.status === "completed"
                ? "Work completed"
                : "Planned services"}
            </h2>
            {selected.visit_services?.length ? (
              selected.visit_services.map((s: any) => (
                <div
                  className={`live-check ${s.deferred_reason ? "deferred" : ""}`}
                  key={s.id}
                >
                  <i>{s.completed ? "✓" : "○"}</i>
                  <div>
                    <span>{s.service_name}</span>
                    {s.approval_status === "pending" && (
                      <small>
                        Pending your approval ·{" "}
                        {s.price_delta_cents > 0 ? "+" : "−"}$
                        {(Math.abs(s.price_delta_cents) / 100).toFixed(2)}
                      </small>
                    )}
                    {s.deferred_reason && (
                      <small>
                        Moved from an earlier visit: {s.deferred_reason}
                      </small>
                    )}
                    {selected.report_published_at && !s.completed && (
                      <small>Not completed on this visit</small>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <Empty
                icon="✓"
                title="Checklist pending"
                copy="Your service team has not added services yet."
              />
            )}
          </article>
          <article className="live-card">
            <p>TECHNICIAN NOTE</p>
            <h2>{selected.technician_name || "Your service team"}</h2>
            <span>
              {selected.technician_note ||
                "A service note will appear here when your technician adds one."}
            </span>
            {selected.status === "completed" && (
              <button
                className="visit-photo-action"
                onClick={() => go("Photos")}
              >
                <i aria-hidden="true">▧</i>
                <span>View service photos</span>
                <strong aria-hidden="true">→</strong>
              </button>
            )}
          </article>
        </div>
      </section>
    );
  return (
    <section>
      <Title
        eyebrow="YOUR VISIT SCHEDULE"
        title="Visits"
        copy="Every quarterly visit and service report from your service record."
      />
      <div className="live-list">
        {visits.length ? (
          visits.map((v: any) => (
            <article key={v.id}>
              <div>
                <b>Visit {v.quarter}</b>
                <small>
                  {fmt(v.scheduled_start, { month: "short", day: "numeric" })}
                </small>
              </div>
              <span>
                <h2>{v.title}</h2>
                <small>
                  {v.technician_name || "Technician not assigned"} ·{" "}
                  {v.visit_services?.length || 0} services
                </small>
              </span>
              <em>{visitStatus(v)}</em>
              <button onClick={() => setSelected(v)}>View details →</button>
            </article>
          ))
        ) : (
          <Empty
            icon="⌁"
            title="No visits yet"
            copy="Once your service team creates a visit, it will appear here."
          />
        )}
      </div>
      <ServiceMovementHistory memberId={memberId} visits={visits} memberView />
    </section>
  );
}
function Photos({ photos }: any) {
  return (
    <section>
      <Title
        eyebrow="YOUR PROPERTY, DOCUMENTED"
        title="Photos"
        copy="Private service photos organized by quarterly visit and touch-up."
      />
      {photos.length ? (
        <MemberPhotos photos={photos} />
      ) : (
        <Empty
          icon="▧"
          title="No service photos yet"
          copy="Before-and-after photos will appear after your service team uploads them."
        />
      )}
    </section>
  );
}
function MemberPhoto({ photo }: any) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    db.storage
      .from("care-photos")
      .createSignedUrl(photo.storage_path, 3600)
      .then(({ data }) => setUrl(data?.signedUrl || ""));
  }, [photo.storage_path]);
  return (
    <figure>
      {url ? (
        <img src={url} alt={photo.caption || "Service photo"} />
      ) : (
        <div />
      )}
      <figcaption>
        <b>{photo.caption || "Service photo"}</b>
        <span>
          {photo.stage || "other"} · {fmt(photo.created_at)}
        </span>
      </figcaption>
    </figure>
  );
}
function TouchUps({ member, requests, reload, show }: any) {
  const [open, setOpen] = useState(false),
    [form, setForm] = useState({
      issue_type: "Green algae",
      description: "",
      preferred_day: "Either",
      preferred_time: "Anytime",
    });
  const nowParts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        year: "numeric",
        month: "2-digit",
      })
        .formatToParts(new Date())
        .filter((x) => x.type !== "literal")
        .map((x) => [x.type, x.value]),
    ),
    monthKey = `${nowParts.year}-${nowParts.month}-01`,
    nextMonthLabel = new Date(
      Number(nowParts.year),
      Number(nowParts.month),
      1,
    ).toLocaleDateString("en-US", { month: "long", day: "numeric" }),
    used = requests.some(
      (r: any) =>
        r.benefit_month === monthKey &&
        r.consumes_benefit !== false &&
        !["declined", "cancelled", "paid_service_recommended"].includes(
          r.status,
        ),
    );
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (used)
      return show("Your included touch-up for this month is already in use.");
    const property = member.properties?.[0];
    if (!property) return show("Property record missing.");
    const { error } = await db
      .from("touchup_requests")
      .insert({ ...form, member_id: member.id, property_id: property.id });
    if (error)
      return show(
        error.code === "23505"
          ? "Your included touch-up for this month is already in use."
          : "Request could not be submitted.",
      );
    setOpen(false);
    setForm({ ...form, description: "" });
    show("Touch-up request submitted.");
    void reload();
  };
  return (
    <section>
      <div className="live-title-action">
        <Title
          eyebrow="MEMBER PRIORITY"
          title="Touch-Ups"
          copy={
            used
              ? `This month's included touch-up is in use. Your next one is available ${nextMonthLabel}.`
              : "One included priority touch-up is available each calendar month."
          }
        />
        <button
          disabled={used}
          title={
            used
              ? "This month’s touch-up benefit is already in use."
              : undefined
          }
          onClick={() => setOpen(!open)}
        >
          {used ? "Monthly benefit used" : "+ New request"}
        </button>
      </div>
      {open && !used && (
        <form className="live-form" onSubmit={submit}>
          <label>
            Issue type
            <select
              value={form.issue_type}
              onChange={(e) => setForm({ ...form, issue_type: e.target.value })}
            >
              {[
                "Green algae",
                "Spider webs",
                "Dirty siding",
                "Window issue",
                "Gutter issue",
                "Patio / porch",
                "Other",
              ].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label className="wide">
            What did you notice?
            <textarea
              required
              rows={4}
              value={form.description}
              onChange={(e) =>
                setForm({ ...form, description: e.target.value })
              }
            />
          </label>
          <label>
            Preferred days
            <select
              value={form.preferred_day}
              onChange={(e) =>
                setForm({ ...form, preferred_day: e.target.value })
              }
            >
              <option>Weekdays</option>
              <option>Weekends</option>
              <option>Either</option>
            </select>
          </label>
          <label>
            Preferred time
            <select
              value={form.preferred_time}
              onChange={(e) =>
                setForm({ ...form, preferred_time: e.target.value })
              }
            >
              <option>Morning</option>
              <option>Afternoon</option>
              <option>Anytime</option>
            </select>
          </label>
          <button>Submit request →</button>
        </form>
      )}
      <div className="live-list">
        {requests.length ? (
          requests.map((r: any) => (
            <article key={r.id}>
              <div>
                <b>✦</b>
                <small>
                  {fmt(r.created_at, { month: "short", day: "numeric" })}
                </small>
              </div>
              <span>
                <h2>{r.issue_type}</h2>
                <small>{r.description}</small>
                {r.member_note && <small>Update: {r.member_note}</small>}
                {r.assigned_staff_name && (
                  <small>Assigned to {r.assigned_staff_name}</small>
                )}
                <small>
                  {r.status === "paid_service_recommended"
                    ? `Paid service recommended${r.recommended_price != null ? `: ${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(r.recommended_price))}` : ""}`
                    : r.consumes_benefit === false
                      ? "Not counted toward your monthly touch-up"
                      : "Included in your plan"}
                </small>
              </span>
              <em>{r.status.replaceAll("_", " ")}</em>
            </article>
          ))
        ) : (
          <Empty
            icon="✦"
            title="No touch-up requests"
            copy="Use your monthly touch-up whenever a small exterior issue appears."
          />
        )}
      </div>
    </section>
  );
}
function Home({ member, visits, touches, go }: any) {
  const p = member.properties?.[0],
    m = member.memberships?.[0],
    [areas, setAreas] = useState<any[]>([]);
  useEffect(() => {
    if (p?.id)
      db.from("home_health_items")
        .select("*")
        .eq("property_id", p.id)
        .order("sort_order")
        .then(({ data }) => setAreas(data || []));
  }, [p?.id, p?.home_health]);
  const score = p?.home_health ?? 0,
    rating =
      score >= 90
        ? "Excellent"
        : score >= 75
          ? "Good"
          : score >= 60
            ? "Fair"
            : score > 0
              ? "Needs attention"
              : "Not assessed";
  return (
    <section>
      <Title
        eyebrow="YOUR PROPERTY"
        title="My Home"
        copy="Your live property, Home Health assessment, and maintenance record."
      />
      <article className="live-property member-home-card">
        <i>⌂</i>
        <div>
          <small>PRIMARY PROPERTY</small>
          <h2>{p?.address_line1 || "Property pending"}</h2>
          <p>
            {p
              ? `${p.city}, ${p.state} ${p.postal_code}`
              : "Contact your service team to complete your property."}
          </p>
          <span>
            {m?.plan_name || "Service plan"} · Member since{" "}
            {fmt(m?.started_on, { month: "long", year: "numeric" })}
          </span>
        </div>
        <strong>
          {score || "—"}
          <small>HOME HEALTH</small>
        </strong>
      </article>
      <section className="member-health-card">
        <div className="member-health-summary">
          <div
            className="member-health-ring"
            style={{ "--score": score } as React.CSSProperties}
          >
            <strong>{score || "—"}</strong>
            <small>/100</small>
          </div>
          <div>
            <p>HOME HEALTH ASSESSMENT</p>
            <h2>{rating}</h2>
            <span>
              {p?.health_summary ||
                "Your service team will add an assessment summary after inspecting your property."}
            </span>
          </div>
        </div>
        <div className="member-health-areas">
          {areas.length
            ? areas.map((a: any) => (
                <div key={a.id}>
                  <span>
                    <b>{a.label}</b>
                    <em>{a.score}</em>
                  </span>
                  <i>
                    <u style={{ width: `${a.score}%` }} />
                  </i>
                  <small>{a.note || `${a.label} condition score`}</small>
                </div>
              ))
            : [
                "Siding",
                "Roof",
                "Gutters",
                "Concrete",
                "Windows",
                "Deck / Fence",
              ].map((label) => (
                <div className="preview" key={label}>
                  <span>
                    <b>{label}</b>
                    <em>—</em>
                  </span>
                  <i />
                  <small>Awaiting assessment</small>
                </div>
              ))}
        </div>
      </section>
      <div className="live-two">
        <article className="live-card member-property-details">
          <p>PROPERTY DETAILS</p>
          <dl>
            <div>
              <dt>Estimated size</dt>
              <dd>
                {p?.square_feet
                  ? p.square_feet.toLocaleString() + " sq. ft."
                  : "Not recorded"}
              </dd>
            </div>
            <div>
              <dt>Access notes</dt>
              <dd>{p?.access_notes || "None"}</dd>
            </div>
            <div>
              <dt>Plan status</dt>
              <dd>{m?.status || member.status}</dd>
            </div>
          </dl>
        </article>
        <article className="live-card watch-card-live">
          <p>THINGS WE’RE WATCHING</p>
          <h2>{p?.watch_title || "Nothing urgent"}</h2>
          <span>
            {p?.watch_note ||
              "Your service team will publish property observations here."}
          </span>
          <button onClick={() => go("Touch-Ups")}>View touch-ups →</button>
        </article>
      </div>
      <section className="live-card">
        <p>MAINTENANCE TIMELINE</p>
        <h2>Recorded visits</h2>
        {visits.length ? (
          visits
            .slice()
            .reverse()
            .map((v: any) => (
              <div className="live-timeline" key={v.id}>
                <b>
                  Y{v.service_year || 1} · V{v.quarter}
                </b>
                <span>
                  <strong>{v.title}</strong>
                  <small>
                    {fmt(v.scheduled_start)} · {v.visit_services?.length || 0}{" "}
                    services
                  </small>
                </span>
                <em>{visitStatus(v)}</em>
              </div>
            ))
        ) : (
          <Empty
            icon="⌁"
            title="No maintenance history"
            copy="Completed visits will build your property timeline."
          />
        )}
      </section>
    </section>
  );
}
function Rewards({ brand, member, referrals, rewards, show }: any) {
  const m = member.memberships?.[0],
    link = `${location.origin}/refer/${brand.slug}?ref=${encodeURIComponent(member.member_number)}`,
    birthday = member.birth_month
      ? new Date(2026, member.birth_month - 1).toLocaleDateString("en-US", {
          month: "long",
        })
      : "Add your birthday month in Profile";
  const copy = () => {
    navigator.clipboard?.writeText(link);
    show("Referral link copied.");
  };
  return (
    <section>
      <Title
        eyebrow="MEMBER PERKS"
        title="Rewards"
        copy="Automatic member-only savings plus one free month for every verified referral."
      />
      <div className="live-kpis">
        <article>
          <small>VERIFIED REFERRALS</small>
          <b>{m?.referrals_verified || 0}</b>
        </article>
        <article>
          <small>FREE MONTHS EARNED</small>
          <b>{m?.free_months_earned || 0}</b>
        </article>
        <article>
          <small>AVAILABLE REWARDS</small>
          <b>{rewards.length}</b>
          <span>from your current plan</span>
        </article>
        <article>
          <small>BIRTHDAY MONTH</small>
          <b>{member.birth_month ? "SET" : "—"}</b>
          <span>{birthday}</span>
        </article>
      </div>
      <article className="live-card">
        <p>BUILT-IN REWARDS</p>
        <h2>Included with every active membership</h2>
        <div className="reward-perks">
          {rewards.length ? (
            rewards.map((reward: string, index: number) => (
              <div key={`${reward}-${index}`}>
                <b>☆ {reward}</b>
                <span>Included with your active membership.</span>
              </div>
            ))
          ) : (
            <div>
              <b>No rewards are currently listed</b>
              <span>
                Your service team will publish new member rewards here.
              </span>
            </div>
          )}
        </div>
      </article>
      <article className="live-card">
        <p>YOUR REFERRAL LINK</p>
        <h2>Share with a neighbor</h2>
        <div className="live-link">
          <span>{link}</span>
          <button onClick={copy}>Copy link</button>
        </div>
      </article>
      <article className="live-card">
        <p>REFERRAL HISTORY</p>
        <h2>{referrals.length} recorded referrals</h2>
        {referrals.length ? (
          referrals.map((r: any) => (
            <div className="live-timeline" key={r.id}>
              <b>{r.status === "verified" ? "✓" : "○"}</b>
              <span>
                <strong>{r.referred_name}</strong>
                <small>{r.referred_email || fmt(r.created_at)}</small>
              </span>
              <em>{r.status}</em>
            </div>
          ))
        ) : (
          <Empty
            icon="☆"
            title="No referrals yet"
            copy="Share your personal link to start earning free months."
          />
        )}
      </article>
    </section>
  );
}
function Profile({ member, onChange, show, signOut }: any) {
  const p = member.properties?.[0],
    [form, setForm] = useState({
      first_name: member.first_name,
      last_name: member.last_name,
      phone: member.phone || "",
      birth_month: member.birth_month || "",
      notification_email: member.notification_email,
      access_notes: p?.access_notes || "",
    }),
    [saving, setSaving] = useState(false),
    [password, setPassword] = useState(""),
    [confirmPassword, setConfirmPassword] = useState("");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password && password.length < 8)
      return show("Password must be at least 8 characters.");
    if (password !== confirmPassword) return show("Passwords do not match.");
    setSaving(true);
    const [{ data, error }] = await Promise.all([
      db
        .from("members")
        .update({
          first_name: form.first_name,
          last_name: form.last_name,
          phone: form.phone || null,
          birth_month: form.birth_month ? Number(form.birth_month) : null,
          notification_email: form.notification_email,
          onboarding_complete: true,
          updated_at: new Date().toISOString(),
        })
        .eq("id", member.id)
        .select("*,properties(*),memberships(*)")
        .single(),
      p
        ? db
            .from("properties")
            .update({ access_notes: form.access_notes || null })
            .eq("id", p.id)
        : Promise.resolve(),
    ]);
    if (!error && password) {
      const { error: passwordError } = await db.auth.updateUser({ password });
      if (passwordError) {
        setSaving(false);
        return show(`Password could not be updated: ${passwordError.message}`);
      }
      setPassword("");
      setConfirmPassword("");
    }
    setSaving(false);
    if (error) return show("Profile could not be saved.");
    onChange(data);
    show("Profile saved.");
  };
  return (
    <section>
      <Title
        eyebrow="MEMBER ACCOUNT"
        title="Settings"
        copy="Manage your profile, notifications, property access, and password."
      />
      <form className="live-form" onSubmit={save}>
        <label>
          First name
          <input
            required
            value={form.first_name}
            onChange={(e) => setForm({ ...form, first_name: e.target.value })}
          />
        </label>
        <label>
          Last name
          <input
            required
            value={form.last_name}
            onChange={(e) => setForm({ ...form, last_name: e.target.value })}
          />
        </label>
        <label>
          Email
          <input disabled value={member.email} />
        </label>
        <label>
          Phone
          <input
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
        </label>
        <label>
          Birthday month
          <select
            value={form.birth_month}
            onChange={(e) => setForm({ ...form, birth_month: e.target.value })}
          >
            <option value="">Choose month</option>
            {Array.from({ length: 12 }, (_, i) => (
              <option value={i + 1} key={i}>
                {new Date(2026, i).toLocaleDateString("en-US", {
                  month: "long",
                })}
              </option>
            ))}
          </select>
        </label>
        <label className="wide">
          Property access notes
          <textarea
            rows={4}
            value={form.access_notes}
            onChange={(e) => setForm({ ...form, access_notes: e.target.value })}
          />
        </label>
        <label className="live-check-option">
          <input
            type="checkbox"
            checked={form.notification_email}
            onChange={(e) =>
              setForm({ ...form, notification_email: e.target.checked })
            }
          />{" "}
          Email notifications
        </label>
        <div className="settings-password wide">
          <p>SECURITY</p>
          <h2>Set or change password</h2>
          <span>
            Use at least 8 characters. After saving, you can sign in with your
            email and password.
          </span>
          <div>
            <label>
              New password
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <label>
              Confirm password
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </label>
          </div>
        </div>
        <button disabled={saving}>{saving ? "Saving…" : "Save profile"}</button>
        <button type="button" className="secondary" onClick={signOut}>
          Sign out
        </button>
      </form>
    </section>
  );
}
function Notices({ items, close, reload }: any) {
  const mark = async (n: any) => {
    if (!n.read_at)
      await db
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", n.id);
    void reload();
  };
  return (
    <>
      <button
        className="live-backdrop"
        aria-label="Close notifications"
        onClick={close}
      />
      <aside
        className="live-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="notifications-title"
      >
        <div>
          <p>UPDATES</p>
          <h2 id="notifications-title">Notifications</h2>
          <button aria-label="Close notifications" onClick={close}>
            ×
          </button>
        </div>
        {items.length ? (
          items.map((n: any) => (
            <button className="live-notice" key={n.id} onClick={() => mark(n)}>
              <i>{n.read_at ? "✓" : "●"}</i>
              <span>
                <b>{n.title}</b>
                <small>
                  {n.body} · {fmt(n.created_at)}
                </small>
              </span>
            </button>
          ))
        ) : (
          <Empty
            icon="♢"
            title="No notifications"
            copy="Updates will appear here."
          />
        )}
      </aside>
    </>
  );
}
function MemberInbox({ member, items, reload, show }: any) {
  const [text, setText] = useState("");
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    const { data, error } = await db.functions.invoke("member-send-message", {
      body: { body: text.trim() },
    });
    if (error || data?.error)
      return show(
        data?.error || error?.message || "Message could not be sent.",
      );
    setText("");
    show("Message sent to your service team.");
    void reload();
  };
  return (
    <section className="member-inbox-page">
      <Title
        eyebrow="DIRECT SUPPORT"
        title="Inbox"
        copy="Text your service team and keep every reply in one place."
      />
      <div className="member-inbox-thread">
        {items.length ? (
          items.map((message: any) => (
            <article
              key={message.id}
              className={message.sender_type === "member" ? "mine" : "theirs"}
            >
              <p>{message.body}</p>
              <small>
                {message.sender_type === "member" ? "You" : "Service team"} ·{" "}
                {fmt(message.created_at, {
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </small>
            </article>
          ))
        ) : (
          <Empty
            icon="◌"
            title="Start a conversation"
            copy="Send your service team a message whenever you need help."
          />
        )}
      </div>
      <form onSubmit={send}>
        <textarea
          aria-label="Text your service team"
          rows={3}
          maxLength={1600}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Write a message…"
        />
        <div>
          <span>{text.length}/1600</span>
          <button disabled={!text.trim()}>Send message →</button>
        </div>
      </form>
    </section>
  );
}
function Messages({ member, session, items, close, reload, show }: any) {
  const [text, setText] = useState("");
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    const { data, error } = await db.functions.invoke("member-send-message", {
      body: { body: text.trim() },
    });
    if (error || data?.error)
      return show(
        data?.error || error?.message || "Message could not be sent.",
      );
    setText("");
    show("Message sent.");
    void reload();
  };
  return (
    <>
      <button
        className="live-backdrop"
        aria-label="Close Concierge"
        onClick={close}
      />
      <aside
        className="live-panel live-message-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="concierge-title"
      >
        <div>
          <p>MEMBER SUPPORT</p>
          <h2 id="concierge-title">Concierge</h2>
          <button aria-label="Close Concierge" onClick={close}>
            ×
          </button>
        </div>
        <section>
          {items.length ? (
            items.map((m: any) => (
              <article
                className={m.sender_type === "member" ? "mine" : "theirs"}
                key={m.id}
              >
                {m.body}
                <small>
                  {fmt(m.created_at, {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </small>
              </article>
            ))
          ) : (
            <Empty
              icon="◌"
              title="Start a conversation"
              copy="Send your service team a message whenever you need help."
            />
          )}
        </section>
        <form onSubmit={send}>
          <textarea
            aria-label="Message to the service team"
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Write a message…"
          />
          <button>Send →</button>
        </form>
      </aside>
    </>
  );
}
