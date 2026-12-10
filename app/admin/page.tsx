"use client";
import "../admin-settings.css";
import { useEffect, useRef, useState } from "react";
import { initialAuthCallbackType, supabase } from "../supabase";
import { useAuthSession } from "../use-auth-session";
import AdminWorkspace from "../admin-workspace";
import HealthAdmin from "../health-admin";
import AdminDashboard from "../admin-dashboard";
import CeoDashboard from "../ceo-dashboard";
import EstimatesAdmin from "../estimates-admin";
import JobsAdmin from "../jobs-admin";
import CustomersAdmin from "../customers-admin";
import InvoicesAdmin from "../invoices-admin";
import VisitsAdmin from "../visits-admin";
import OperationsAdmin from "../operations-admin";
import AgreementsAdmin from "../agreements-admin";
import WorkspaceSettings from "../workspace-settings";
import OnboardingGuide from "../onboarding-guide";
import TemplateSettings from "../template-settings";
import ScheduleAdmin from "../schedule-admin";
import TodayOperations from "../today-operations";
import BusinessInbox from "../business-inbox";
import CommunicationsSettings from "../communications-settings";
import ServiceLibrary from "../service-library";
import NotificationSettings from "../notification-settings";
import CustomerNotificationSettings from "../customer-notification-settings";
import PaymentSettings from "../payment-settings";
import TeamSettings from "../team-settings";
import TechnicianApp from "../technician-app";
import CrmBillingSettings, { loadCrmState, type CrmState } from "../crm-billing-settings";
import AdminNotificationBell from "../admin-notification-bell";
import { RescheduleHost } from "../reschedule";
import {
  FALLBACK_BRAND,
  initials,
  useTenantBrandDom,
  type TenantBrand,
} from "../tenant-brand";
import { Icon } from "../theme/icons";
import "../theme/design-system.css";
import "../theme/auth.css";
import "../theme/phone.css";
import { PageHead } from "../theme/ui";

const NAV = [
  ["Getting Started", "Getting started", "start", "Workspace"],
  ["Dashboard", "Dashboard", "dashboard", "Workspace"],
  ["CEO", "CEO dashboard", "chart", "Workspace"],
  ["Today", "Today", "today", "Workspace"],
  ["Schedule", "Schedule", "calendar", "Workspace"],
  ["Inbox", "Inbox", "inbox", "Workspace"],
  ["Members", "Members", "members", "Customers"],
  ["Agreements", "Agreements", "agreement", "Customers"],
  ["Visits", "Visits & services", "drop", "Customers"],
  ["Customers", "Customers", "user", "One-time work"],
  ["Estimates", "Estimates", "clipboard", "One-time work"],
  ["Jobs", "One-time jobs", "briefcase", "One-time work"],
  ["Invoices", "Invoices", "receipt", "One-time work"],
  ["Operations", "Touch-ups", "wrench", "Operations"],
  ["Home Health", "Home health", "heart", "Operations"],
  ["Settings", "Settings", "settings", "Account"],
];

const SETTINGS_SECTIONS = new Set([
    "Settings",
    "Workspace",
    "Templates",
    "Price Book",
    "Communications",
    "Team",
    "Notifications",
    "Customer alerts",
    "Payments",
    "Billing",
  ]),
  ADMIN_SECTIONS = new Set([
    ...NAV.map(([route]) => route),
    ...SETTINGS_SECTIONS,
  ]),
  ADMIN_PAGE_KEY = "rewash:admin-page";

export default function AdminPage() {
  const onboardingOpened = useRef(false);
  const { session, loading, callbackError } = useAuthSession();
  // Reload the company only when the login or its company actually changes.
  const loginKey = session
    ? `${session.user.id}:${session.user.app_metadata?.role || ""}:${session.user.app_metadata?.organization_id || ""}`
    : "";
  const brandLoadedFor = useRef("");
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [sent, setSent] = useState(false),
    [error, setError] = useState(""),
    [toast, setToast] = useState(""),
    [section, setSection] = useState(() => {
      if (typeof window === "undefined") return "Dashboard";
      const saved = sessionStorage.getItem(ADMIN_PAGE_KEY);
      return saved && ADMIN_SECTIONS.has(saved) ? saved : "Dashboard";
    }),
    [history, setHistory] = useState<string[]>([]),
    [menu, setMenu] = useState(false),
    [brand, setBrand] = useState<TenantBrand>(FALLBACK_BRAND),
    [brandLoading, setBrandLoading] = useState(false),
    [crm, setCrm] = useState<CrmState | null>(null);
  useEffect(() => {
    if (callbackError) setError(callbackError);
  }, [callbackError]);
  useEffect(() => {
    const redirectRecovery = (event: string) => {
      if (event === "PASSWORD_RECOVERY")
        window.location.replace("/set-password?admin=1");
    };
    const hash = new URLSearchParams(window.location.hash.slice(1));
    if (hash.get("type") === "recovery")
      window.location.replace(`/set-password?admin=1${window.location.hash}`);
    else if (initialAuthCallbackType === "recovery")
      // The client already stored the recovery session and cleared the hash.
      window.location.replace("/set-password?admin=1");
    const { data } = supabase.auth.onAuthStateChange((event) =>
      redirectRecovery(event),
    );
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (!session) brandLoadedFor.current = "";
    if (!session || session.user.app_metadata?.role !== "admin") return;
    if (brandLoadedFor.current === loginKey) return;
    brandLoadedFor.current = loginKey;
    setBrandLoading(true);
    void (async () => {
      try {
      const loginOrganizationId = session.user.app_metadata
        ?.organization_id as string | undefined;
      let organizationId: string | undefined;
      // The platform owner works in whichever company they last switched to,
      // which the switch stores on the login. Everyone else uses their own
      // company membership, because the id on the login can go stale.
      const isPlatformOwner =
        session.user.app_metadata?.platform_role === "owner";
      if (isPlatformOwner && loginOrganizationId)
        organizationId = loginOrganizationId;
      else {
        const { data: membership } = await withTimeout(
          supabase
            .from("organization_users")
            .select("organization_id")
            .eq("auth_user_id", session.user.id)
            .limit(1)
            .maybeSingle(),
          "looking up your company",
        );
        // Prefer the actual membership; the id stored on the login can go stale
        // when a company record is recreated.
        organizationId = membership?.organization_id || loginOrganizationId;
      }
      if (!organizationId) {
        setError("Your company workspace could not be found.");
        setBrandLoading(false);
        return;
      }
      const { data, error } = await withTimeout(
        supabase
          .from("organizations")
          .select(
            "id,name,slug,program_name,logo_url,primary_color,accent_color,support_email,onboarding_steps,onboarding_completed_at",
          )
          .eq("id", organizationId)
          .single(),
        "loading your company settings",
      );
      if (data) setBrand(data as TenantBrand);
      if (error)
        setError("Your company branding could not be loaded: " + error.message);
      else if (!data)
        setError("Your company workspace could not be found.");
      } catch (loadError) {
        setError(
          "Your company workspace could not be loaded. Refresh to try again. " +
            (loadError instanceof Error ? loadError.message : ""),
        );
      } finally {
        setBrandLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loginKey]);
  useEffect(() => {
    if (
      brand.id &&
      !brand.onboarding_completed_at &&
      !onboardingOpened.current
    ) {
      onboardingOpened.current = true;
      setSection("Getting Started");
    }
  }, [brand.id, brand.onboarding_completed_at]);
  // ReWash Club subscription: drives the trial banner and the unpaid lock.
  useEffect(() => {
    if (!brand.id) return;
    void loadCrmState(brand.id).then(({ data }) => {
      // If billing can't be checked (e.g. not deployed yet), never lock anyone out.
      if (data) setCrm(data);
    });
  }, [brand.id]);
  useTenantBrandDom(brand, Boolean(session));
  const signIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (signInError) setError("The email or password is incorrect.");
  };
  const resetPassword = async () => {
    if (!email.trim()) return setError("Enter your admin email first.");
    setError("");
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(
      email.trim(),
      { redirectTo: `${window.location.origin}/set-password?admin=1` },
    );
    if (resetError) setError(resetError.message);
    else setSent(true);
  };
  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(""), 2600);
  };
  useEffect(() => {
    if (window.location.hash === "#schedule") setSection("Schedule");
    // Back from Stripe's company signup.
    if (window.location.hash === "#payments") setSection("Payments");
    // Back from Stripe Checkout or the billing portal.
    if (window.location.hash === "#billing") setSection("Billing");
  }, []);
  useEffect(() => {
    sessionStorage.setItem(ADMIN_PAGE_KEY, section);
  }, [section]);
  const go = (name: string) => {
    if (name !== section)
      setHistory((current) => [...current, section].slice(-12));
    setSection(name);
    window.history.replaceState(
      null,
      "",
      name === "Schedule" ? "#schedule" : window.location.pathname,
    );
    setMenu(false);
  };
  // Opens Members with the add-member form showing. AdminWorkspace restores an
  // open form from this session key, so a draft in progress is kept as-is.
  const addMember = () => {
    const key = `rewash:add-member:${brand.slug || "default"}`;
    if (!sessionStorage.getItem(key))
      sessionStorage.setItem(key, JSON.stringify({ open: true }));
    if (section === "Members") {
      setSection("Dashboard");
      setTimeout(() => setSection("Members"));
    } else go("Members");
  };
  const goBack = () => {
    const previous = history.at(-1) || "Dashboard";
    setHistory((current) => current.slice(0, -1));
    setSection(previous);
    window.history.replaceState(
      null,
      "",
      previous === "Schedule" ? "#schedule" : window.location.pathname,
    );
    setMenu(false);
  };
  // Only cover the screen while the company is loading the first time. Covering
  // it again later would unmount every open form.
  if (loading || (brandLoading && !brand.id)) return <Loading brand={brand} />;
  if (!session)
    return (
      <main className="ds-auth">
        <section className="ds-auth-side">
          <div className="ds-auth-brand">
            <b>RW</b>
            <span><strong>ReWash Club</strong><small>For service companies</small></span>
          </div>
          <div className="ds-auth-pitch">
            <h1>Run every service plan from one place.</h1>
            <p>Members, agreements, visits, touch-ups, photos and messages for your whole team.</p>
          </div>
          <small className="ds-auth-fine">Company staff only</small>
        </section>
        <section className="ds-auth-main">
          <div className="ds-auth-card">
            <h2>{sent ? "Check your email" : "Sign in to your company"}</h2>
            <p className="ds-auth-sub">
              {sent ? `We sent a password reset link to ${email}.` : "Admins and technicians: use your email and password."}
            </p>
            {!sent ? (
              <form onSubmit={signIn} className="ds-auth-form">
                <label htmlFor="admin-email">Email</label>
                <input id="admin-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                <div className="ds-auth-row"><label htmlFor="admin-password">Password</label><button className="ds-auth-link" type="button" onClick={resetPassword}>Forgot password?</button></div>
                <input id="admin-password" type="password" required minLength={8} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                <button className="ds-auth-submit">Sign in</button>
              </form>
            ) : (
              <button className="ds-auth-secondary" onClick={() => setSent(false)}>Use a different email</button>
            )}
            {error && <div className="ds-auth-error">{error}</div>}
          </div>
        </section>
      </main>
    );
  // Technicians get their own "My day" screen and nothing else.
  if (session.user.app_metadata?.role === "technician")
    return <TechnicianApp />;
  if (session.user.app_metadata?.role !== "admin")
    return (
      <main className="ds-auth-state">
        <div className="ds-auth-card">
          <span className="ds-auth-tag">Admin access needed</span>
          <h2>This account isn&apos;t a company admin.</h2>
          <p className="ds-auth-sub">Ask your company owner to invite you, or open the member portal instead.</p>
          <a className="ds-auth-submit" href="/">Open member portal</a>
          <button className="ds-auth-secondary" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </main>
    );
  if (!brand.id)
    return error ? (
      <main className="ds-auth-state">
        <div className="ds-auth-card">
          <span className="ds-auth-tag ds-auth-tag-bad">Couldn&apos;t load</span>
          <h2>Your workspace didn&apos;t load.</h2>
          <p className="ds-auth-sub">{error}</p>
          <button className="ds-auth-submit" onClick={() => window.location.reload()}>Try again</button>
          <button className="ds-auth-secondary" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </main>
    ) : (
      <Loading brand={brand} />
    );
  const settingsPage = section === "Settings" ? "Workspace" : section;
  const settingsContent =
    settingsPage === "Templates" ? (
      <TemplateSettings
        organizationId={brand.id}
        programName={brand.program_name}
        showToast={showToast}
      />
    ) : settingsPage === "Price Book" ? (
      <ServiceLibrary
        organizationId={brand.id}
        showToast={showToast}
        onChange={() => {}}
      />
    ) : settingsPage === "Team" ? (
      <TeamSettings organizationId={brand.id} showToast={showToast} />
    ) : settingsPage === "Notifications" ? (
      <NotificationSettings
        organizationId={brand.id}
        userId={session.user.id}
        showToast={showToast}
      />
    ) : settingsPage === "Customer alerts" ? (
      <CustomerNotificationSettings organizationId={brand.id} showToast={showToast} />
    ) : settingsPage === "Payments" ? (
      <PaymentSettings organizationId={brand.id} showToast={showToast} />
    ) : settingsPage === "Billing" ? (
      <CrmBillingSettings organizationId={brand.id} state={crm} onState={setCrm} showToast={showToast} />
    ) : settingsPage === "Communications" ? (
      <CommunicationsSettings
        organizationId={brand.id}
        companyName={brand.name}
        companySlug={brand.slug}
        showToast={showToast}
      />
    ) : (
      <WorkspaceSettings
        organizationId={brand.id}
        showToast={showToast}
        onBrandChange={setBrand}
      />
    );
  const settings = (
    <section className="ds-page admin-settings">
      <PageHead
        title="Settings"
        subtitle="Your company, brand, services, templates, messaging, team, payments and billing."
      />
      <div className="ds-tabs" role="tablist" aria-label="Settings sections">
        {[
          ["Workspace", "Company & brand"],
          ["Templates", "Service templates"],
          ["Price Book", "Price book"],
          ["Communications", "Messaging"],
          ["Team", "Team"],
          ["Notifications", "Team alerts"],
          ["Customer alerts", "Customer alerts"],
          ["Payments", "Payments"],
          ["Billing", "Billing"],
        ].map(([route, label]) => (
          <button
            key={route}
            role="tab"
            aria-selected={settingsPage === route}
            className={settingsPage === route ? "active" : ""}
            onClick={() => go(route)}
          >
            {label}
          </button>
        ))}
      </div>
      {settingsContent}
    </section>
  );
  // Unpaid or trial over: the admin can only reach Billing. The platform owner
  // can still open the workspace to help.
  const locked = Boolean(crm?.access.locked && !crm.platform_owner);
  const billingBanner =
    crm && !locked && section !== "Billing" &&
    ((crm.access.state === "trial" && !crm.access.has_plan && (crm.access.days_left ?? 99) <= 7) ||
      crm.access.state === "grace" ||
      (crm.access.locked && crm.platform_owner)) ? (
      <div className={`crm-banner ${crm.access.state === "trial" ? "" : "is-bad"}`} role="status">
        <Icon name={crm.access.state === "trial" ? "calendar" : "alert"} size={18} />
        <span>
          {crm.access.locked
            ? "This company's subscription is inactive. Its admins can only open Billing until they pay."
            : crm.access.state === "grace"
              ? `Your last ReWash Club payment failed. Update your card within ${crm.access.days_left} day${crm.access.days_left === 1 ? "" : "s"} to keep full access.`
              : crm.access.days_left
                ? `Your free trial ends in ${crm.access.days_left} day${crm.access.days_left === 1 ? "" : "s"}. Choose a plan to keep your workspace running.`
                : "Your free trial ends today. Choose a plan to keep your workspace running."}
        </span>
        <button className="ds-btn ds-btn-sm" onClick={() => go("Billing")}>
          {crm.access.state === "grace" ? "Update card" : "Go to billing"}
        </button>
      </div>
    ) : null;
  const content = locked ? (
    <section className="ds-page crm-locked">
      <PageHead
        title="Billing"
        subtitle="Your workspace is paused until your ReWash Club subscription is active again. Nothing has been deleted."
      />
      <CrmBillingSettings organizationId={brand.id} state={crm} onState={setCrm} showToast={showToast} />
    </section>
  ) : section === "Getting Started" ? (
      <OnboardingGuide
        brand={brand}
        navigate={go}
        showToast={showToast}
        onBrandChange={setBrand}
      />
    ) : SETTINGS_SECTIONS.has(section) ? (
      settings
    ) : section === "Dashboard" ? (
      <AdminDashboard
        organizationId={brand.id}
        navigate={go}
        programName={brand.program_name}
        companyName={brand.name}
      />
    ) : section === "CEO" ? (
      <CeoDashboard
        organizationId={brand.id}
        showToast={showToast}
        navigate={go}
        programName={brand.program_name}
      />
    ) : section === "Today" ? (
      <TodayOperations
        organizationId={brand.id}
        showToast={showToast}
        navigate={go}
        programName={brand.program_name}
      />
    ) : section === "Schedule" ? (
      <ScheduleAdmin
        organizationId={brand.id}
        showToast={showToast}
        navigate={go}
        programName={brand.program_name}
      />
    ) : section === "Inbox" ? (
      <BusinessInbox
        organizationId={brand.id}
        companyName={brand.name}
        showToast={showToast}
      />
    ) : section === "Members" ? (
      <AdminWorkspace
        organizationId={brand.id}
        portalSlug={brand.slug}
        navigate={go}
        showToast={showToast}
        programName={brand.program_name}
        companyName={brand.name}
      />
    ) : section === "Agreements" ? (
      <AgreementsAdmin
        organizationId={brand.id}
        portalSlug={brand.slug}
        showToast={showToast}
        programName={brand.program_name}
      />
    ) : section === "Visits" ? (
      <VisitsAdmin
        showToast={showToast}
        programName={brand.program_name}
        organizationId={brand.id}
      />
    ) : section === "Customers" ? (
      <CustomersAdmin organizationId={brand.id} showToast={showToast} navigate={go} />
    ) : section === "Estimates" ? (
      <EstimatesAdmin organizationId={brand.id} showToast={showToast} navigate={go} programName={brand.program_name} />
    ) : section === "Jobs" ? (
      <JobsAdmin organizationId={brand.id} showToast={showToast} navigate={go} />
    ) : section === "Invoices" ? (
      <InvoicesAdmin organizationId={brand.id} showToast={showToast} navigate={go} />
    ) : section === "Operations" ? (
      <OperationsAdmin
        organizationId={brand.id}
        showToast={showToast}
        programName={brand.program_name}
        companyName={brand.name}
      />
    ) : (
      <HealthAdmin organizationId={brand.id} showToast={showToast} />
    );
  const visibleNav = brand.onboarding_completed_at
    ? NAV.filter(([route]) => route !== "Getting Started")
    : NAV;
  const groups = [...new Set(visibleNav.map((item) => item[3]))];
  const isActive = (route: string) =>
    section === route ||
    (route === "Settings" && SETTINGS_SECTIONS.has(section));
  const links = (
    <nav aria-label="Admin">
      {groups.map((group) => (
        <div className="ds-nav-group" key={group}>
          {group !== "Account" && <div className="nav-label">{group}</div>}
          {visibleNav
            .filter((item) => item[3] === group)
            .map(([route, label, icon]) => (
              <button
                key={route}
                className={
                  isActive(route)
                    ? "nav-item active admin-link"
                    : "nav-item admin-link"
                }
                aria-current={isActive(route) ? "page" : undefined}
                onClick={() => go(route)}
              >
                <Icon name={icon} />
                {label}
              </button>
            ))}
        </div>
      ))}
    </nav>
  );
  const platformOwner =
    session.user.app_metadata?.platform_role === "owner" &&
    session.user.email?.toLowerCase() === "kiddsprowash@gmail.com";
  return (
    <main className="app-shell">
      {menu && (
        <button
          className="admin-menu-backdrop"
          aria-label="Close menu"
          onClick={() => setMenu(false)}
        />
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
        {links}
        <div className="sidebar-bottom">
          {platformOwner && (
            <a className="rewash-console-link" href="/rewash">
              <Icon name="switch" /> Switch company
            </a>
          )}
          <div className="profile-mini">
            <div className="avatar">{initials(brand.name)}</div>
            <span>
              <strong>{brand.name}</strong>
              <small>{session.user.email}</small>
            </span>
            <button
              aria-label="Sign out"
              title="Sign out"
              onClick={() => supabase.auth.signOut()}
            >
              <Icon name="signout" />
            </button>
          </div>
          <small className="powered-by">Powered by ReWash Club</small>
        </div>
      </aside>
      <section className="content">
        <header className="topbar ds-topbar">
          <button
            className="admin-menu-button"
            aria-label="Open admin navigation"
            aria-expanded={menu}
            onClick={() => setMenu(true)}
          >
            <Icon name="menu" size={20} />
          </button>
          <div className="mobile-brand">
            {brand.logo_url ? (
              <img src={brand.logo_url} alt="" />
            ) : (
              <div className="ds-brand-mark">{initials(brand.name)}</div>
            )}
            <strong>{NAV.find(([route]) => route === section)?.[1] || section}</strong>
          </div>
          {section !== "Dashboard" && (
            <button className="ds-back" onClick={goBack}>
              <Icon name="back" size={16} /> Back
            </button>
          )}
          <div className="top-actions">
            {!locked && (<>
            <AdminNotificationBell
              organizationId={brand.id}
              userId={session.user.id}
              navigate={go}
            />
            <button className="ds-btn" onClick={() => go("Agreements")}>
              Send agreement
            </button>
            <button className="ds-btn ds-btn-primary" onClick={addMember} aria-label="Add member">
              <Icon name="plus" size={16} /> <span className="top-label">Add member</span><span className="top-label-short">Member</span>
            </button>
            </>)}
          </div>
        </header>
        <div className="page">
          {billingBanner}
          {content}
          {!locked && <RescheduleHost organizationId={brand.id} showToast={showToast} />}
        </div>
      </section>
      {toast && (
        <div className="toast" role="status" aria-live="polite">
          <Icon name="check" size={16} />
          {toast}
        </div>
      )}
    </main>
  );
}
function Loading({ brand = FALLBACK_BRAND }: { brand?: TenantBrand }) {
  return (
    <div className="ds-auth-state ds-loading-screen" role="status">
      {brand.logo_url ? (
        <img className="ds-auth-logo" src={brand.logo_url} alt={brand.name} />
      ) : null}
      <span className="ds-spinner" />
      <p>Loading {brand.name || "your workspace"}…</p>
    </div>
  );
}

// A Supabase request that never settles (e.g. a stuck auth lock) must surface as
// an error instead of leaving the admin on its loading screen forever.
function withTimeout<T>(request: PromiseLike<T>, step: string, ms = 15000) {
  return Promise.race([
    Promise.resolve(request),
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`Timed out while ${step}.`)),
        ms,
      ),
    ),
  ]);
}
