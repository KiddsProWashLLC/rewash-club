"use client";
import { companyTimeZone, zoneLabel } from "./company-time.mjs";
import { ToastStack, useToasts } from "./toast";
import PortalDeals from "./portal-deals";
import MemberAgreements from "./member-agreements";
import DrawerBack from "./drawer-back";
import SwipeRow from "./swipe-row";
import { FALLBACK_BRAND, initials, type TenantBrand } from "./tenant-brand";
import { memberRewards as mergeMemberRewards } from "./reward-defaults";
import MemberServiceApprovals from "./member-service-approvals";
import ServiceMovementHistory from "./service-movement-history";
import { formatCareDateTime } from "./local-date-time-input";
import { useEffect, useMemo, useState } from "react";
import "./theme/design-system.css";
import "./theme/touch.css";
import "./theme/phone.css";
import "./theme/portal.css";
import "./theme/portal-engage.css";
import "./theme/fit.css";
import { useTableLabels } from "./table-labels";
import { Icon, type IconName } from "./theme/icons";
import { Stat, StatusPill } from "./theme/ui";
import type { Session } from "@supabase/supabase-js";
import { primaryFirst } from "./primary-home";
import { supabase as db } from "./supabase";
import { callFunction } from "./payments";
import { currentMembership, visitOrderQuarters } from "./plan-helpers";
import { usePortalCheckIn } from "./portal-usage";
import {
  LatestBeforeAfterCard,
  LiveStatus,
  ManagePlan,
  MemberQuickActions,
  NextVisitCard,
  PhotoTimeline,
  PlanRequestDrawer,
  PlanValueCard,
  type RequestKind,
} from "./member-engage";
const NAV: [string, string, IconName, string][] = [
  ["Dashboard", "Overview", "home", "Your plan"],
  ["Visits", "Visits", "calendar", "Your plan"],
  ["Photos", "Photos", "photo", "Your plan"],
  ["Touch-Ups", "Touch-ups", "sparkle", "Your plan"],
  ["My Home", "Home health", "heart", "Your plan"],
  ["Agreements", "Agreement", "agreement", "Account"],
  ["Inbox", "Messages", "inbox", "Account"],
  ["Rewards", "Rewards", "gift", "Account"],
  ["Settings", "Settings", "settings", "Account"],
];
const TABS = ["Dashboard", "Visits", "Touch-Ups", "Inbox"];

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
  new Date(value).toLocaleDateString("en-CA", { timeZone: companyTimeZone() });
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
      timeZone: companyTimeZone(),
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
  useTableLabels();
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
    toasts = useToasts(),
    [menu, setMenu] = useState(false),
    [panels, setPanels] = useState({ messages: false, notices: false }),
    [planActive, setPlanActive] = useState(false),
    [planVisits, setPlanVisits] = useState(4),
    [agreement, setAgreement] = useState<any>(null),
    [request, setRequest] = useState<{ kind: RequestKind; visit?: any } | null>(null),
    [requestBump, setRequestBump] = useState(0),
    [quickOpen, setQuickOpen] = useState(false),
    [scrolled, setScrolled] = useState(false),
    // iPhone Duo side menu folded into one bubble (same setting as the admin app).
    [railFolded, setRailFolded] = useState(() => {
      try {
        return typeof window !== "undefined" && localStorage.getItem("rewash:duo-rail-folded") === "1";
      } catch {
        return false;
      }
    });
  const property = member.properties?.[0],
    membership = currentMembership(member.memberships);
  useEffect(() => {
    sessionStorage.setItem(memberPageKey, page);
  }, [memberPageKey, page]);
  // Lets the company see how often members use their portal.
  usePortalCheckIn(member.id, page);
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
          .select("id,status,starts_on,accepted_at,service_schedule,recurring_amount,billing_frequency,setup_amount")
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
        // No property yet (e.g. imported): skip it rather than send an empty
        // id, which fails and blanks the whole portal.
        property?.id
          ? db.from("home_health_items").select("*").eq("property_id", property.id).order("sort_order")
          : Promise.resolve({ data: [] as any[], error: null }),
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
    if (current.data) onMemberChange(primaryFirst([current.data as any])[0]);
    setPlanActive(hasAcceptedAgreement);
    // A plan can have fewer than 4 visits a year (a twice-a-year plan has 2).
    const signed = (agreements.data || []).find((a: any) => a.status === "accepted");
    setAgreement(signed || null);
    setPlanVisits(signed ? visitOrderQuarters(signed.service_schedule, signed.starts_on || String(signed.accepted_at || "").slice(0, 10)).length : 4);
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
      toasts.push(s);
    },
    go = (p: string) => {
      setMenu(false);
      setQuickOpen(false);
      setPanels({ messages: false, notices: false });
      if (p === page) {
        // Tapping the screen you're on goes back to its top (and out of a visit).
        setSelected(null);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      setPageHistory((items) => [...items, page]);
      // Each screen gets a history entry, so the phone's back swipe and the
      // browser's back button step back through the portal like an app.
      window.history.pushState({ ...(window.history.state || {}), rwMember: p }, "");
      setPage(p);
      setSelected(null);
      window.scrollTo(0, 0);
    },
    goBack = () => {
      if (pageHistory.length && window.history.state?.rwMember) {
        window.history.back();
        return;
      }
      setPageHistory([]);
      window.history.replaceState({ ...(window.history.state || {}), rwMember: "Dashboard" }, "");
      setPage("Dashboard");
      setSelected(null);
      setMenu(false);
      window.scrollTo(0, 0);
    },
    openRequest = (kind: RequestKind, visit?: any) => {
      setQuickOpen(false);
      setMenu(false);
      setRequest({ kind, visit: visit || null });
    };
  useEffect(() => {
    window.history.replaceState({ ...(window.history.state || {}), rwMember: page }, "");
    const onPop = (event: PopStateEvent) => {
      const target = event.state?.rwMember;
      if (typeof target !== "string" || !MEMBER_PAGES.has(target)) return;
      setPage(target);
      setPageHistory((items) => items.slice(0, -1));
      setSelected(null);
      setMenu(false);
      setQuickOpen(false);
      window.scrollTo(0, 0);
    };
    window.addEventListener("popstate", onPop);
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("scroll", onScroll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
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
      (t) => !["completed", "declined", "cancelled", "paid_service_recommended"].includes(t.status),
    ).length;
  if (loading) return <Loading brand={brand} />;
  const pageLabel = NAV.find(([p]) => p === page)?.[1] || page;
  const navButton = ([p, text, icon]: [string, string, IconName, string]) => (
    <button
      key={p}
      className={`nav-item${page === p ? " active" : ""}${TABS.includes(p) ? " is-tab" : ""}`}
      aria-current={page === p ? "page" : undefined}
      onClick={() => go(p)}
    >
      <Icon name={icon} />
      <span className="mp-nav-text">{text}</span>
      {p === "Touch-Ups" && openTouches > 0 ? <span className="ds-count">{openTouches}</span> : null}
    </button>
  );
  return (
    <main className="app-shell mp-shell">
      {menu && (
        <button className="admin-menu-backdrop" aria-label="Close member navigation" onClick={() => setMenu(false)} />
      )}
      <aside className={`sidebar ds-sidebar ${menu ? "mobile-open" : ""}`}>
        <div className="admin-mobile-menu-head">
          <b>Menu</b>
          <button aria-label="Close menu" onClick={() => setMenu(false)}>
            <Icon name="close" />
          </button>
        </div>
        <div className="brand ds-brand">
          {brand.logo_url ? (
            <img className="brand-logo" src={brand.logo_url} alt="" />
          ) : (
            <div className="ds-brand-mark">{initials(brand.name)}</div>
          )}
          <span>
            <strong>{brand.name}</strong>
            <small>{brand.program_name}</small>
          </span>
        </div>
        <nav aria-label="Member portal sections">
          {["Your plan", "Account"].map((group) => (
            <div className="ds-nav-group" key={group}>
              <div className="nav-label">{group}</div>
              {NAV.filter((item) => item[3] === group).map(navButton)}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className="mp-help" onClick={() => setPanels({ ...panels, messages: true })}>
            <Icon name="inbox" size={18} />
            <span><b>Need something?</b><small>Message the {brand.name} team</small></span>
          </button>
          <div className="profile-mini">
            <div className="avatar">{initials(`${member.first_name} ${member.last_name}`)}</div>
            <span>
              <strong>{member.first_name} {member.last_name}</strong>
              <small>Member #{member.member_number}</small>
            </span>
            <button aria-label="Sign out" title="Sign out" onClick={signOut}>
              <Icon name="signout" />
            </button>
          </div>
          <small className="powered-by">Powered by ReWash Club</small>
        </div>
      </aside>
      <section className="content">
        <header className={`topbar ds-topbar${scrolled ? " is-scrolled" : ""}${TABS.includes(page) ? "" : " has-back"}`}>
          <button className="admin-menu-button" aria-label="Open member navigation" aria-expanded={menu} onClick={() => setMenu(true)}>
            <Icon name="menu" size={20} />
          </button>
          {!TABS.includes(page) && (
            // Screens below the tabs get a labeled back button like an
            // iPhone app (phone.css shows it on phones and the Duo).
            <button className="ds-phone-back" onClick={goBack} aria-label={`Back to ${NAV.find(([p]) => p === (pageHistory.at(-1) || "Dashboard"))?.[1] || "Overview"}`}>
              <Icon name="back" size={22} />
              <span>{NAV.find(([p]) => p === (pageHistory.at(-1) || "Dashboard"))?.[1] || "Overview"}</span>
            </button>
          )}
          <div className="mobile-brand">
            {brand.logo_url ? (
              <img src={brand.logo_url} alt="" />
            ) : (
              <div className="ds-brand-mark">{initials(brand.name)}</div>
            )}
            <strong>{page === "Dashboard" ? brand.name : pageLabel}</strong>
          </div>
          {page !== "Dashboard" && (
            <button className="ds-back" onClick={goBack}>
              <Icon name="back" size={16} /> Back
            </button>
          )}
          <div className="top-actions">
            <button className="ds-btn mp-bell" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} onClick={() => setPanels({ ...panels, notices: true })}>
              <Icon name="bell" size={18} />
              <span className="ds-hide-sm">Notifications</span>
              {unread > 0 && <span className="ds-unread">{unread}</span>}
            </button>
            <button className="ds-btn ds-btn-primary ds-hide-sm" onClick={() => go("Touch-Ups")}>
              <Icon name="plus" size={16} /> Request touch-up
            </button>
          </div>
        </header>
        <div className="page mp-page">
          <div className="ds-view" key={page}>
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
              planVisits={planVisits}
              go={go}
              touchups={touchups}
              photos={photos}
              agreement={agreement}
              changeDate={(v: any) => openRequest("reschedule", v)}
              openVisit={(v: any) => {
                go("Visits");
                setSelected(v);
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
              request={openRequest}
            />
          )}{" "}
          {page === "Photos" && <Photos photos={photos} visits={visits} touchups={touchups} />}{" "}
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
              companyName={brand.name}
              managePlan={<ManagePlan memberId={member.id} upcoming={upcoming || null} open={openRequest} bump={requestBump} />}
            />
          )}
          </div>
          {request && (
            <PlanRequestDrawer
              kind={request.kind}
              visit={request.visit}
              upcoming={upcoming || null}
              memberId={member.id}
              close={() => setRequest(null)}
              show={show}
              onSent={() => setRequestBump((n) => n + 1)}
            />
          )}
        </div>
      </section>
      <nav className={`ds-tabbar mp-tabs${railFolded ? " is-folded" : ""}`} aria-label="Quick navigation">
        {NAV.filter(([p]) => TABS.includes(p)).map(([p, text, icon]) => (
          <button key={p} className={page === p && !menu ? "active" : undefined} aria-current={page === p ? "page" : undefined} onClick={() => go(p)}>
            <Icon name={icon} size={22} />
            <span>{text}</span>
          </button>
        ))}
        <button className={menu || !TABS.includes(page) ? "active" : undefined} aria-expanded={menu} aria-label="More screens" onClick={() => { setQuickOpen(false); setMenu((open) => !open); }}>
          <Icon name="more" size={22} />
          <span>More</span>
        </button>
        {/* iPhone Duo only (phone.css): folds the side menu into one bubble. */}
        <button
          className="ds-rail-toggle"
          aria-expanded={!railFolded}
          aria-label={railFolded ? "Show menu" : "Hide menu"}
          onClick={() => {
            const next = !railFolded;
            setRailFolded(next);
            try {
              localStorage.setItem("rewash:duo-rail-folded", next ? "1" : "0");
            } catch {
              /* private mode: just don't remember */
            }
          }}
        >
          <Icon name="chevron" size={20} />
          <span>{railFolded ? "Show menu" : "Hide menu"}</span>
        </button>
      </nav>
      <MemberQuickActions
        open={quickOpen}
        setOpen={(next) => {
          setQuickOpen(next);
          if (next) setMenu(false);
        }}
        actions={[
          { key: "touchup", icon: "sparkle", label: "Request a touch-up", run: () => go("Touch-Ups") },
          { key: "message", icon: "inbox", label: "Message the team", run: () => setPanels({ messages: true, notices: false }) },
          ...(upcoming ? [{ key: "move", icon: "calendar" as const, label: "Change my next visit", run: () => openRequest("reschedule", upcoming) }] : []),
          { key: "photos", icon: "photo", label: "See my photos", run: () => go("Photos") },
          { key: "refer", icon: "gift", label: "Refer a neighbor", run: () => go("Rewards") },
        ]}
      />

      {panels.notices && (
        <Notices
          items={notifications}
          close={() => setPanels({ ...panels, notices: false })}
          reload={load}
          memberId={member.id}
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
      <ToastStack toasts={toasts} />
    </main>
  );
}
function Loading({ brand = FALLBACK_BRAND }: { brand?: TenantBrand }) {
  return (
    <div className="ds-auth-state ds-loading-screen" role="status">
      {brand.logo_url ? <img className="ds-auth-logo" src={brand.logo_url} alt={brand.name} /> : null}
      <span className="ds-spinner" />
      <p>Loading your {brand.program_name} account…</p>
    </div>
  );
}
function Title({
  eyebrow,
  title,
  copy,
  actions,
}: {
  eyebrow?: string;
  title: string;
  copy?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="ds-page-head mp-title">
      <div>
        {eyebrow && <p className="mp-eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {copy && <p>{copy}</p>}
      </div>
      {actions && <div className="ds-page-actions">{actions}</div>}
    </div>
  );
}
function Empty({
  icon,
  title,
  copy,
}: {
  icon: IconName | string;
  title: string;
  copy: string;
}) {
  const known = ["calendar", "photo", "sparkle", "heart", "agreement", "inbox", "gift", "home", "check", "alert"];
  return (
    <div className="mp-empty">
      <span className="ds-icon-tile"><Icon name={known.includes(icon) ? icon : "sparkle"} size={20} /></span>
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
  planVisits = 4,
  go,
  openVisit,
  touchups = [],
  photos = [],
  agreement = null,
  changeDate,
}: any) {
  const activate = (event: React.KeyboardEvent, action: () => void) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      action();
    }
  };
  const property = member.properties?.[0],
    membership = currentMembership(member.memberships),
    services = upcoming?.visit_services || [],
    realVisitCount = visits.length,
    displayedYear =
      upcoming?.service_year ||
      Math.max(1, ...visits.map((visit: any) => visit.service_year || 1));
  const today = formatCareDateTime(new Date().toISOString(), { weekday: "long", month: "long", day: "numeric" });
  const pending = visitStatus(upcoming) === "missed";
  return (
    <div className="ds-page mp-dash">
      <Title
        eyebrow={today}
        title={`${greeting()}, ${member.first_name}`}
        copy={planActive ? `Your home is covered by ${brand.program_name}.` : "Your agreement is being prepared. Visits and benefits unlock once you accept it."}
        actions={<span className={`ds-pill ${planActive ? "ds-pill-ok" : "ds-pill-warn"}`}>{planActive ? "Plan active" : "Agreement pending"}</span>}
      />
      <LiveStatus visits={visits} touchups={touchups} openVisit={openVisit} />
      <div className="mp-hero">
        {upcoming ? (
          <NextVisitCard upcoming={upcoming} missed={pending} openVisit={openVisit} changeDate={changeDate} />
        ) : (
          <section className="ds-card"><Empty icon="calendar" title="No visit scheduled yet" copy={planActive ? `Your ${brand.program_name} team will add your next visit here.` : "Visits appear after you accept your agreement."} /></section>
        )}
        <article className="ds-card mp-member-card" role="link" tabIndex={0} onClick={() => go("Settings")} onKeyDown={(event) => activate(event, () => go("Settings"))}>
          <div className="mp-member-top">
            {brand.logo_url ? <img src={brand.logo_url} alt={brand.name} /> : <div className="ds-brand-mark">{initials(brand.name)}</div>}
            <span className="ds-pill ds-pill-info">Member</span>
          </div>
          <h2>{member.first_name} {member.last_name}</h2>
          <dl className="ds-kv">
            <div><dt>Member number</dt><dd>#{member.member_number}</dd></div>
            <div><dt>Plan</dt><dd>{membership?.plan_name || brand.program_name}</dd></div>
            <div className="mp-wide"><dt>Property</dt><dd>{property?.address_line1 || "Not added yet"}</dd></div>
          </dl>
        </article>
      </div>
      <MemberServiceApprovals memberId={member.id} programName={brand.program_name} />
      {planActive && (
        <div className="mp-engage-row">
          <PlanValueCard memberId={member.id} visits={visits} touchups={touchups} agreement={agreement} go={go} />
          <LatestBeforeAfterCard photos={photos} visits={visits} touchups={touchups} go={go} />
        </div>
      )}
      <div className="ds-stats">
        <Stat label="Visits done" value={completed} sub={`of ${realVisitCount} this plan`} onClick={() => go("Visits")} />
        <Stat label="Home health" value={property?.home_health ?? "—"} sub={property?.home_health ? "out of 100" : "Not assessed yet"} onClick={() => go("My Home")} />
        <Stat label="Open touch-ups" value={touches} sub="Tap to request one" onClick={() => go("Touch-Ups")} />
        <Stat label="Free months earned" value={membership?.free_months_earned || 0} sub={`${referrals.length} referral${referrals.length === 1 ? "" : "s"}`} onClick={() => go("Rewards")} />
      </div>
      <div className="mp-dash-cols">
        <section className="ds-card">
          <div className="ds-card-head"><h2>This year&apos;s visits</h2><span className="ds-card-meta">Year {displayedYear}</span><div className="ds-card-actions"><button className="ds-link" onClick={() => go("Visits")}>All visits <Icon name="chevron" size={14} /></button></div></div>
          <div className="mp-quarters">
            {Array.from({ length: planVisits }, (_, i) => i + 1).map((q) => {
              // A customer with two plans: this grid follows the plan shown on Home.
              const v = visits.find((x: any) => (x.service_year || 1) === displayedYear && x.quarter === q && (!x.agreement_id || !agreement?.id || x.agreement_id === agreement.id));
              const st = v ? visitStatus(v) : "";
              return (
                <button key={q} className={`mp-quarter ${st === "completed" ? "done" : ""} ${v && v.id === upcoming?.id ? "next" : ""}`} onClick={() => (v ? openVisit(v) : go("Visits"))}>
                  <span className="mp-quarter-top"><b>Visit {q}{v?.calendar_quarter ? ` · Q${v.calendar_quarter}` : ""}</b>{v ? <StatusPill status={st === "not scheduled" ? "unscheduled" : st} /> : <StatusPill status="locked" label={planActive ? "Pending" : "Locked"} tone="idle" />}</span>
                  <span className="mp-quarter-title">{v?.title || (planActive ? "Not created yet" : "After your agreement")}</span>
                  <small>{v ? fmt(v.scheduled_start) : planActive ? "Your team will schedule it" : "Unlocks after you accept"}</small>
                </button>
              );
            })}
          </div>
        </section>
        <section className="ds-card">
          <div className="ds-card-head"><h2>Shortcuts</h2></div>
          <div className="ds-list">
            {([
              ["Touch-Ups", "sparkle", "Request a touch-up", "Included with your plan each month"],
              ["Photos", "photo", "Service photos", "Before and after from every visit"],
              ["Agreement", "agreement", "Your agreement", "Terms, services and pricing"],
              ["Inbox", "inbox", "Messages", `Talk to the ${brand.name} team`],
            ] as [string, IconName, string, string][]).map(([target, icon, t, sub]) => (
              <button key={t} className="ds-route-pick" onClick={() => go(target === "Agreement" ? "Agreements" : target)}>
                <span className="ds-icon-tile"><Icon name={icon} size={18} /></span>
                <span className="ds-item-body"><b>{t}</b><small>{sub}</small></span>
                <Icon name="chevron" size={16} />
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
function Visits({
  memberId,
  visits,
  selected,
  setSelected,
  property,
  go,
  request,
}: any) {
  const st = (v: any) => {
    const x = visitStatus(v);
    return x === "not scheduled" ? "unscheduled" : x;
  };
  if (selected) {
    const services = selected.visit_services || [];
    return (
      <div className="ds-page">
        <button className="ds-back ds-back-inline" onClick={() => setSelected(null)}>
          <Icon name="back" size={16} /> All visits
        </button>
        <section className="ds-card mp-report-head">
          <div className="mp-report-title">
            <div>
              <p className="mp-eyebrow">Year {selected.service_year || 1} · Visit {selected.quarter}</p>
              <h1>{selected.title}</h1>
            </div>
            <StatusPill status={st(selected)} />
          </div>
          <dl className="ds-kv mp-report-meta">
            <div><dt>Date</dt><dd>{fmt(selected.scheduled_start, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}</dd></div>
            <div><dt>Arrival</dt><dd>{selected.scheduled_start ? fmt(selected.scheduled_start, { hour: "numeric", minute: "2-digit", hour12: true }) : "To be scheduled"}</dd></div>
            <div><dt>Technician</dt><dd>{selected.technician_name || "Not assigned yet"}</dd></div>
            <div><dt>Property</dt><dd>{property?.address_line1 || "Your property"}</dd></div>
          </dl>
        </section>
        {!["completed", "cancelled", "on_the_way", "in_progress"].includes(selected.status) && request && (
          <div className="mp-visit-actions">
            <button className="ds-btn" onClick={() => request("reschedule", selected)}><Icon name="calendar" size={16} /> {selected.scheduled_start ? "Change date" : "Ask for a date"}</button>
            <button className="ds-btn ds-btn-ghost" onClick={() => request("skip", selected)}>Skip this visit</button>
          </div>
        )}
        {selected.preparation_instructions && !["completed", "cancelled"].includes(selected.status) && (
          <div className="ds-callout mp-callout">
            <Icon name="alert" size={16} />
            <div><b>Before your visit</b><p>{selected.preparation_instructions}</p></div>
          </div>
        )}
        <div className="ds-grid-2">
          <section className="ds-card">
            <div className="ds-card-head">
              <h2>{selected.status === "completed" ? "Work completed" : "Planned services"}</h2>
              <span className="ds-card-meta">{services.filter((x: any) => x.completed).length} of {services.length} done</span>
            </div>
            {services.length ? (
              <div className="ds-list">
                {services.map((s: any) => (
                  <div className={`ds-item mp-check ${s.completed ? "done" : ""}`} key={s.id}>
                    <span className="ds-tick">{s.completed && <Icon name="check" size={14} />}</span>
                    <span className="ds-item-body">
                      <b>{s.service_name}</b>
                      {s.approval_status === "pending" && (
                        <small className="mp-warn">Waiting for your approval · {s.price_delta_cents > 0 ? "+" : "−"}${(Math.abs(s.price_delta_cents) / 100).toFixed(2)}</small>
                      )}
                      {s.deferred_reason && <small>Moved from an earlier visit: {s.deferred_reason}</small>}
                      {selected.report_published_at && !s.completed && <small className="mp-warn">Not completed on this visit</small>}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <Empty icon="check" title="No services listed yet" copy="Your service team hasn't added the checklist for this visit." />
            )}
          </section>
          <section className="ds-card">
            <div className="ds-card-head"><h2>Note from your technician</h2></div>
            <div className="ds-card-body">
              <div className="mp-note-author"><span className="ds-avatar">{initials(selected.technician_name || "Team")}</span><b>{selected.technician_name || "Your service team"}</b></div>
              <p className="mp-note-text">{selected.technician_note || "Your technician's note will show up here after the visit."}</p>
              {selected.recommendation_title && (
                <div className="ds-quote" style={{ marginTop: 14 }}><b>Recommendation</b>{selected.recommendation_title}{selected.recommendation_note ? ` · ${selected.recommendation_note}` : ""}</div>
              )}
              {selected.status === "completed" && (
                <div className="ds-form-actions"><button className="ds-btn" onClick={() => go("Photos")}><Icon name="photo" size={16} /> View photos</button></div>
              )}
            </div>
          </section>
        </div>
      </div>
    );
  }
  return (
    <div className="ds-page">
      <Title title="Visits" copy="Every visit in your plan, with the report from each one." />
      <section className="ds-card">
        {visits.length ? (
          <div className="ds-list">
            {visits.map((v: any) => (
              <button key={v.id} className="ds-route-pick mp-visit-row" onClick={() => setSelected(v)}>
                <span className="mp-date-tile">
                  <small>{v.scheduled_start ? fmt(v.scheduled_start, { month: "short" }) : "TBD"}</small>
                  <b>{v.scheduled_start ? fmt(v.scheduled_start, { day: "numeric" }) : "–"}</b>
                </span>
                <span className="ds-item-body">
                  <b>{v.title}</b>
                  <small>Visit {v.quarter}{v.calendar_quarter ? ` · Q${v.calendar_quarter}` : ""} · {v.technician_name || "Technician not assigned"} · {v.visit_services?.length || 0} services</small>
                </span>
                <StatusPill status={st(v)} />
                <Icon name="chevron" size={16} />
              </button>
            ))}
          </div>
        ) : (
          <Empty icon="calendar" title="No visits yet" copy="Once your service team creates a visit, it will appear here." />
        )}
      </section>
      <ServiceMovementHistory memberId={memberId} visits={visits} memberView />
    </div>
  );
}
function Photos({ photos, visits, touchups }: any) {
  return (
    <div className="ds-page">
      <Title title="Photos" copy="Before and after photos from every visit and touch-up." />
      {photos.length ? (
        <PhotoTimeline photos={photos} visits={visits} touchups={touchups} />
      ) : (
        <section className="ds-card"><Empty icon="photo" title="No photos yet" copy="Photos show up here after your service team uploads them." /></section>
      )}
    </div>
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
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false),
    [form, setForm] = useState({
      issue_type: "Green algae",
      description: "",
      preferred_day: "Either",
      preferred_time: "Anytime",
    });
  const nowParts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: companyTimeZone(),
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
    if (busy) return;
    setBusy(true);
    const { error } = await db
      .from("touchup_requests")
      .insert({ ...form, member_id: member.id, property_id: property.id });
    setBusy(false);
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
  const money = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v);
  return (
    <div className="ds-page">
      <Title
        title="Touch-ups"
        copy={used ? `This month's included touch-up is in use. Your next one opens ${nextMonthLabel}.` : "Your plan includes one touch-up each month for small things between visits."}
        actions={
          <button className="ds-btn ds-btn-primary" disabled={used} title={used ? "This month's touch-up is already in use." : undefined} onClick={() => setOpen(!open)}>
            {used ? "Used this month" : <><Icon name="plus" size={16} /> Request a touch-up</>}
          </button>
        }
      />
      <section className="ds-card mp-benefit">
        <span className={`ds-icon-tile ${used ? "" : "mp-tile-ok"}`}><Icon name={used ? "calendar" : "sparkle"} size={18} /></span>
        <span className="ds-item-body"><b>{used ? "Monthly touch-up used" : "1 touch-up available this month"}</b><small>{used ? `Next one available ${nextMonthLabel}.` : "Tell us what you noticed and when works for you."}</small></span>
      </section>
      {open && !used && (
        <section className="ds-card">
          <div className="ds-card-head"><h2>New touch-up request</h2></div>
          <form className="ds-card-body" onSubmit={submit}>
            <div className="ds-form-grid">
              <label className="ds-field wide">What needs attention?
                <select value={form.issue_type} onChange={(e) => setForm({ ...form, issue_type: e.target.value })}>
                  {["Green algae", "Spider webs", "Dirty siding", "Window issue", "Gutter issue", "Patio / porch", "Other"].map((x) => <option key={x}>{x}</option>)}
                </select>
              </label>
              <label className="ds-field wide">Tell us more
                <textarea required rows={4} placeholder="e.g. Green spots on the north side of the deck" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </label>
              <label className="ds-field">Best days
                <select value={form.preferred_day} onChange={(e) => setForm({ ...form, preferred_day: e.target.value })}>
                  <option>Weekdays</option><option>Weekends</option><option>Either</option>
                </select>
              </label>
              <label className="ds-field">Best time
                <select value={form.preferred_time} onChange={(e) => setForm({ ...form, preferred_time: e.target.value })}>
                  <option>Morning</option><option>Afternoon</option><option>Anytime</option>
                </select>
              </label>
            </div>
            <div className="ds-form-actions">
              <button type="button" className="ds-btn ds-btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
              <button className="ds-btn ds-btn-primary" disabled={busy}>{busy ? "Sending…" : "Send request"}</button>
            </div>
          </form>
        </section>
      )}
      <section className="ds-card">
        <div className="ds-card-head"><h2>Your requests</h2><span className="ds-card-meta">{requests.length}</span></div>
        {requests.length ? (
          <div className="ds-list">
            {requests.map((r: any) => (
              <div className="ds-item mp-touch-row" key={r.id}>
                <span className="mp-date-tile"><small>{fmt(r.created_at, { month: "short" })}</small><b>{fmt(r.created_at, { day: "numeric" })}</b></span>
                <span className="ds-item-body">
                  <b>{r.issue_type}</b>
                  {r.description && <small>{r.description}</small>}
                  {r.scheduled_start && !["completed", "declined", "cancelled"].includes(r.status) && (
                    <small className="mp-update">
                      Scheduled {new Date(r.scheduled_start).toLocaleString("en-US", { timeZone: companyTimeZone(), weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      {r.scheduled_end ? ` to ${new Date(r.scheduled_end).toLocaleString("en-US", { timeZone: companyTimeZone(), hour: "numeric", minute: "2-digit" })}` : ""} {zoneLabel()}
                    </small>
                  )}
                  {r.member_note && <small className="mp-update">Update from your team: {r.member_note}</small>}
                  <small>
                    {r.status === "paid_service_recommended"
                      ? `Paid service recommended${r.recommended_price != null ? `: ${money(Number(r.recommended_price))}` : ""}`
                      : r.consumes_benefit === false ? "Not counted toward your monthly touch-up" : "Included in your plan"}
                    {r.assigned_staff_name ? ` · ${r.assigned_staff_name}` : ""}
                  </small>
                </span>
                <StatusPill status={r.status} />
              </div>
            ))}
          </div>
        ) : (
          <Empty icon="sparkle" title="No requests yet" copy="Spot something small between visits? Request a touch-up and we'll take care of it." />
        )}
      </section>
    </div>
  );
}
function Home({ member, visits, touches, go }: any) {
  const p = member.properties?.[0],
    m = currentMembership(member.memberships),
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
  const tone = score >= 75 ? "ok" : score >= 60 ? "warn" : score > 0 ? "bad" : "idle";
  const list = areas.length ? areas : ["Siding", "Roof", "Gutters", "Concrete", "Windows", "Deck / Fence"].map((label) => ({ id: label, label, score: null, note: "" }));
  return (
    <div className="ds-page">
      <Title title="Home health" copy="How your home's exterior is doing, area by area, from your latest assessment." />
      <div className="mp-health">
        <section className="ds-card">
          <div className="ds-card-body ds-health-overall">
            <div className={`ds-ring ds-ring-${tone}`} style={{ "--score": score } as React.CSSProperties}><span><strong>{score || "—"}</strong><small>of 100</small></span></div>
            <b className="ds-health-rating">{rating}</b>
            <p className="ds-note">{p?.health_summary || "Your service team adds a summary after inspecting your home."}</p>
          </div>
        </section>
        <section className="ds-card">
          <div className="ds-card-head"><h2>By area</h2></div>
          <div className="ds-list">
            {list.map((a: any) => (
              <div className="ds-item mp-area" key={a.id}>
                <span className="mp-area-top"><b>{a.label}</b><span className={`ds-area-score ${a.score == null ? "" : a.score >= 75 ? "ok" : a.score >= 60 ? "warn" : a.score > 0 ? "bad" : ""}`}>{a.score ?? "—"}</span></span>
                <span className="mp-bar"><i style={{ width: `${a.score || 0}%` }} /></span>
                <small>{a.note || (a.score == null ? "Waiting for assessment" : "")}</small>
              </div>
            ))}
          </div>
        </section>
      </div>
      <div className="ds-grid-2">
        <section className="ds-card">
          <div className="ds-card-head"><h2>Your property</h2></div>
          <div className="ds-card-body">
            <div className="mp-property"><span className="ds-icon-tile"><Icon name="home" size={18} /></span><span className="ds-item-body"><b>{p?.address_line1 || "Property not added yet"}</b><small>{p ? `${p.city}, ${p.state} ${p.postal_code}` : "Contact your service team to add it."}</small></span></div>
            <dl className="ds-kv" style={{ marginTop: 16 }}>
              <div><dt>Plan</dt><dd>{m?.plan_name || "Service plan"}</dd></div>
              <div><dt>Member since</dt><dd>{m?.started_on ? fmt(String(m.started_on).length === 10 ? `${m.started_on}T12:00:00` : m.started_on, { month: "long", year: "numeric" }) : "—"}</dd></div>
              <div><dt>Size</dt><dd>{p?.square_feet ? p.square_feet.toLocaleString() + " sq ft" : "Not recorded"}</dd></div>
              <div><dt>Access notes</dt><dd>{p?.access_notes || "None"}</dd></div>
            </dl>
          </div>
        </section>
        <section className="ds-card">
          <div className="ds-card-head"><h2>Something we&apos;re watching</h2></div>
          <div className="ds-card-body">
            <b className="mp-watch-title">{p?.watch_title || "Nothing urgent right now"}</b>
            <p className="ds-note">{p?.watch_note || "If your technician spots something to keep an eye on, it shows up here."}</p>
            <div className="ds-form-actions"><button className="ds-btn" onClick={() => go("Touch-Ups")}>Request a touch-up</button></div>
          </div>
        </section>
      </div>
      <section className="ds-card">
        <div className="ds-card-head"><h2>Maintenance history</h2><span className="ds-card-meta">{visits.length} visit{visits.length === 1 ? "" : "s"}</span></div>
        {visits.length ? (
          <div className="ds-list">
            {visits.slice().reverse().map((v: any) => {
              const x = visitStatus(v);
              return (
                <div className="ds-item" key={v.id}>
                  <span className="ds-step">{v.quarter}</span>
                  <span className="ds-item-body"><b>{v.title}</b><small>{fmt(v.scheduled_start)} · {v.visit_services?.length || 0} services</small></span>
                  <StatusPill status={x === "not scheduled" ? "unscheduled" : x} />
                </div>
              );
            })}
          </div>
        ) : (
          <Empty icon="calendar" title="No history yet" copy="Completed visits build your home's maintenance record." />
        )}
      </section>
    </div>
  );
}
function Rewards({ brand, member, referrals, rewards, show }: any) {
  const m = currentMembership(member.memberships),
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
    <div className="ds-page">
      <Title title="Rewards" copy="Member perks, plus a free month for every neighbor you refer who joins." />
      <div className="ds-stats">
        <Stat label="Referrals that joined" value={m?.referrals_verified || 0} />
        <Stat label="Free months earned" value={m?.free_months_earned || 0} tone="ok" />
        <Stat label="Member perks" value={rewards.length} sub="With your plan" />
        <Stat label="Birthday month" value={member.birth_month ? birthday : "—"} sub={member.birth_month ? "Set" : "Add it in Settings"} />
      </div>
      <section className="ds-card mp-refer">
        <div className="mp-refer-copy">
          <span className="ds-icon-tile"><Icon name="gift" size={18} /></span>
          <span className="ds-item-body"><b>Share your link</b><small>When a neighbor signs up with it, you get a free month.</small></span>
        </div>
        <div className="mp-refer-link">
          <input readOnly aria-label="Your referral link" value={link} onFocus={(e) => e.currentTarget.select()} />
          <button className="ds-btn ds-btn-primary" onClick={copy}>Copy link</button>
        </div>
      </section>
      <div className="ds-grid-2">
        <section className="ds-card">
          <div className="ds-card-head"><h2>Your member perks</h2></div>
          {rewards.length ? (
            <div className="ds-list">
              {rewards.map((reward: string, index: number) => (
                <div className="ds-item" key={`${reward}-${index}`}>
                  <span className="ds-icon-tile"><Icon name="check" size={16} /></span>
                  <span className="ds-item-body"><b>{reward}</b><small>Included while your plan is active</small></span>
                </div>
              ))}
            </div>
          ) : (
            <Empty icon="gift" title="No perks listed yet" copy="Your service team will add member perks here." />
          )}
        </section>
        <section className="ds-card">
          <div className="ds-card-head"><h2>Your referrals</h2><span className="ds-card-meta">{referrals.length}</span></div>
          {referrals.length ? (
            <div className="ds-list">
              {referrals.map((r: any) => (
                <div className="ds-item" key={r.id}>
                  <span className="ds-avatar">{initials(r.referred_name || "?")}</span>
                  <span className="ds-item-body"><b>{r.referred_name}</b><small>{r.referred_email || fmt(r.created_at)}</small></span>
                  <StatusPill status={r.status} />
                </div>
              ))}
            </div>
          ) : (
            <Empty icon="gift" title="No referrals yet" copy="Share your link to start earning free months." />
          )}
        </section>
      </div>
    </div>
  );
}
function Profile({ member, onChange, show, signOut, companyName, managePlan }: any) {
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
    onChange(primaryFirst([data as any])[0]);
    show("Profile saved.");
  };
  return (
    <form className="ds-page" onSubmit={save}>
      <Title title="Settings" copy="Your details, notifications, home access notes and password." />
      {managePlan}
      <div className="ds-grid-2">
        <section className="ds-card">
          <div className="ds-card-head"><h2>Your details</h2></div>
          <div className="ds-card-body"><div className="ds-form-grid">
            <label className="ds-field">First name<input required value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} /></label>
            <label className="ds-field">Last name<input required value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} /></label>
            <label className="ds-field wide">Email<input disabled value={member.email} /></label>
            <label className="ds-field">Phone<input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
            <label className="ds-field">Birthday month
              <select value={form.birth_month} onChange={(e) => setForm({ ...form, birth_month: e.target.value })}>
                <option value="">Choose a month</option>
                {Array.from({ length: 12 }, (_, i) => <option value={i + 1} key={i}>{new Date(2026, i).toLocaleDateString("en-US", { month: "long" })}</option>)}
              </select>
            </label>
          </div></div>
        </section>
        <div className="ds-stack">
          <section className="ds-card">
            <div className="ds-card-head"><h2>Your home</h2></div>
            <div className="ds-card-body">
              <label className="ds-field">Access notes for your technician
                <textarea rows={4} placeholder="Gate code, pets, where to park…" value={form.access_notes} onChange={(e) => setForm({ ...form, access_notes: e.target.value })} />
              </label>
              <label className="ds-check" style={{ marginTop: 14 }}>
                <input type="checkbox" checked={form.notification_email} onChange={(e) => setForm({ ...form, notification_email: e.target.checked })} />
                Email me about visits and updates
              </label>
            </div>
          </section>
          <PortalDeals memberId={member.id} companyName={companyName} show={show} />
          <section className="ds-card">
            <div className="ds-card-head"><h2>Password</h2><span className="ds-card-meta">At least 8 characters</span></div>
            <div className="ds-card-body"><div className="ds-form-grid">
              <label className="ds-field">New password<input type="password" autoComplete="new-password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
              <label className="ds-field">Confirm password<input type="password" autoComplete="new-password" minLength={8} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} /></label>
            </div></div>
          </section>
        </div>
      </div>
      <div className="ds-card ds-card-foot ds-health-save">
        <button type="button" className="ds-btn ds-btn-ghost" onClick={signOut}><Icon name="signout" size={16} /> Sign out</button>
        <button className="ds-btn ds-btn-primary" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
      </div>
    </form>
  );
}
// Marks the member's own notifications read or unread. The RPC (migration
// 20270112100000_notification_reads.sql) works whatever the table's row rules
// are; until that SQL is run it falls back to a plain update.
async function setNoticesRead(memberId: string, ids: string[] | null, read: boolean) {
  const { error } = await db.rpc("member_set_notifications_read", { p_ids: ids, p_read: read });
  if (!error) return true;
  if (error.code !== "PGRST202" && !/function|schema cache/i.test(error.message || "")) return false;
  if (ids && !ids.length) return true;
  let q = db.from("notifications").update({ read_at: read ? new Date().toISOString() : null }).eq("member_id", memberId);
  q = ids ? q.in("id", ids) : q.is("read_at", null);
  const { error: fallback } = await q;
  return !fallback;
}
type Notice = { id: string; title: string; body?: string | null; created_at: string; read_at?: string | null };
function Notices({ items, close, reload, memberId }: { items: Notice[]; close: () => void; reload: () => unknown; memberId: string }) {
  // Shown read/unread right away; the reload brings the saved state back.
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const isRead = (n: Notice) => (n.id in local ? local[n.id] : !!n.read_at);
  const unread = items.filter((n) => !isRead(n));
  const set = async (ids: string[], read: boolean, all = false) => {
    if (!ids.length) return;
    setLocal((current) => ({ ...current, ...Object.fromEntries(ids.map((id) => [id, read])) }));
    const ok = await setNoticesRead(memberId, all ? null : ids, read);
    if (!ok) setLocal((current) => { const next = { ...current }; ids.forEach((id) => delete next[id]); return next; });
    void reload();
  };
  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close notifications" onClick={close} />
      <aside className="ds-drawer" role="dialog" aria-modal="true" aria-labelledby="notifications-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" aria-label="Close notifications" onClick={close}><DrawerBack close={close} /></button>
        <div className="ds-drawer-body">
          <div className="ds-drawer-head mp-notice-head">
            <div>
              <h2 id="notifications-title">Notifications</h2>
              {items.length > 0 && <small>{unread.length ? `${unread.length} unread` : "All caught up"}</small>}
            </div>
            {items.length > 0 && (
              <button
                className="ds-btn ds-btn-sm mp-notice-all"
                disabled={!unread.length}
                onClick={() => void set(unread.map((n) => n.id), true, true)}
              >
                <Icon name="check" size={14} /> Mark all read
              </button>
            )}
          </div>
          {items.length ? (
            <>
              <ul className="ds-list ds-bordered mp-notice-list">
                {items.map((n) => {
                  const done = isRead(n);
                  return (
                    <SwipeRow key={n.id} className={`mp-notice ${done ? "" : "unread"}`} label={done ? "Mark unread" : "Mark read"} onSwipe={() => void set([n.id], !done)}>
                      <button className="mp-notice-open" onClick={() => { if (!done) void set([n.id], true); }}>
                        <span className="mp-dot" aria-hidden="true" />
                        <span className="ds-item-body"><b>{n.title}</b><small>{n.body}</small><small>{fmt(n.created_at)}</small></span>
                      </button>
                      <button
                        className="rw-read-toggle"
                        aria-label={done ? `Mark unread: ${n.title}` : `Mark read: ${n.title}`}
                        title={done ? "Mark unread" : "Mark read"}
                        onClick={() => void set([n.id], !done)}
                      >
                        {done ? <i className="rw-read-dot" /> : <Icon name="check" size={16} />}
                      </button>
                    </SwipeRow>
                  );
                })}
              </ul>
              <p className="mp-notice-hint">Tap the check to mark one read, or swipe it sideways.</p>
            </>
          ) : (
            <Empty icon="alert" title="You're all caught up" copy="Updates about your visits and requests show up here." />
          )}
        </div>
      </aside>
    </div>
  );
}
function MemberInbox({ member, items, reload, show }: any) {
  const [text, setText] = useState(""),
    [sending, setSending] = useState(false);
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    // callFunction reads the real reason (e.g. "Add a valid mobile number…")
    // instead of "Edge Function returned a non-2xx status code".
    const { error } = await callFunction("member-send-message", { body: text.trim(), member_id: member.id });
    setSending(false);
    if (error) return show(error || "Message could not be sent.");
    setText("");
    show("Message sent to your service team.");
    void reload();
  };
  return (
    <div className="ds-page">
      <Title title="Messages" copy="Talk to your service team. Every reply stays here." />
      <section className="ds-card mp-chat">
        <div className="ds-thread">
          {items.length ? (
            items.map((message: any) => (
              <div key={message.id} className={message.sender_type === "member" ? "ds-bubble ds-bubble-out" : "ds-bubble"}>
                {message.body}
                <small>{message.sender_type === "member" ? "You" : "Service team"} · {fmt(message.created_at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</small>
              </div>
            ))
          ) : (
            <Empty icon="inbox" title="Start a conversation" copy="Send your service team a message whenever you need something." />
          )}
        </div>
        <form className="ds-composer ds-composer-sms" onSubmit={send}>
          <textarea aria-label="Message your service team" rows={2} maxLength={1600} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message…" />
          <div className="ds-composer-foot"><span className="ds-note">{text.length}/1600</span><button className="ds-btn ds-btn-primary" disabled={!text.trim() || sending}>{sending ? "Sending…" : "Send"}</button></div>
        </form>
      </section>
    </div>
  );
}
function Messages({ member, session, items, close, reload, show }: any) {
  const [text, setText] = useState(""),
    [sending, setSending] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    // callFunction reads the real reason (e.g. "Add a valid mobile number…")
    // instead of "Edge Function returned a non-2xx status code".
    const { error } = await callFunction("member-send-message", { body: text.trim(), member_id: member.id });
    setSending(false);
    if (error) return show(error || "Message could not be sent.");
    setText("");
    show("Message sent.");
    void reload();
  };
  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close messages" onClick={close} />
      <aside className="ds-drawer mp-chat-drawer" role="dialog" aria-modal="true" aria-labelledby="concierge-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" aria-label="Close messages" onClick={close}><DrawerBack close={close} /></button>
        <div className="ds-drawer-head mp-chat-head"><h2 id="concierge-title">Message your team</h2><p>Replies show up here and under Messages.</p></div>
        <div className="ds-thread">
          {items.length ? (
            items.map((m: any) => (
              <div className={m.sender_type === "member" ? "ds-bubble ds-bubble-out" : "ds-bubble"} key={m.id}>
                {m.body}
                <small>{fmt(m.created_at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</small>
              </div>
            ))
          ) : (
            <Empty icon="inbox" title="Start a conversation" copy="Send your service team a message whenever you need something." />
          )}
        </div>
        <form className="ds-composer" onSubmit={send}>
          <textarea aria-label="Message to the service team" rows={2} maxLength={1600} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message…" />
          <button className="ds-btn ds-btn-primary" disabled={!text.trim() || sending}>{sending ? "Sending…" : "Send"}</button>
        </form>
      </aside>
    </div>
  );
}
