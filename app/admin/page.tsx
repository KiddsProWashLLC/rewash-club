"use client";
import { markStaffDevice } from "../staff-device";
import { setCompanyTimeZone } from "../company-time.mjs";
import "../admin-settings.css";
import { useEffect, useRef, useState } from "react";
import { initialAuthCallbackType, supabase } from "../supabase";
import { useAuthSession } from "../use-auth-session";
import AdminWorkspace from "../admin-workspace";
import HealthAdmin from "../health-admin";
import AdminDashboard from "../admin-dashboard";
import Reports from "../reports";
import EstimatesAdmin from "../estimates-admin";
import JobsAdmin from "../jobs-admin";
import CustomersAdmin from "../customers-admin";
import InvoicesAdmin from "../invoices-admin";
import UpcomingPayments from "../upcoming-payments";
import CampaignsAdmin from "../campaigns-admin";
import LeadsAdmin from "../leads-admin";
import AutomationsAdmin from "../automations-admin";
import ReviewsAdmin from "../reviews-admin";
import VisitsAdmin from "../visits-admin";
import PlansAdmin from "../plans-admin";
import OperationsAdmin from "../operations-admin";
import AgreementsAdmin from "../agreements-admin";
import WorkspaceSettings from "../workspace-settings";
import OnboardingGuide from "../onboarding-guide";
import ScheduleAdmin from "../schedule-admin";
import TodayOperations from "../today-operations";
import BusinessInbox from "../business-inbox";
import CommunicationsSettings from "../communications-settings";
import ServiceLibrary, { type PriceBookPart } from "../service-library";
import NotificationSettings from "../notification-settings";
import CustomerNotificationSettings from "../customer-notification-settings";
import PaymentSettings from "../payment-settings";
import TeamSettings from "../team-settings";
import TechnicianApp from "../technician-app";
import CrmBillingSettings, { loadCrmState, type CrmState } from "../crm-billing-settings";
import AdminNotificationBell from "../admin-notification-bell";
import { RescheduleHost } from "../reschedule";
import { sectionSlug } from "../admin-links";
import { useIsNativeApp } from "../native-app";
import { useTableLabels } from "../table-labels";
import "../theme/fit.css";
import {
  FALLBACK_BRAND,
  initials,
  useTenantBrandDom,
  type TenantBrand,
} from "../tenant-brand";
import { Icon } from "../theme/icons";
import QuickCreate from "../quick-create";
import TasksAdmin from "../tasks";
import GlobalSearch from "../global-search";
import { setRecentOrganization } from "../recent-records";
import "../theme/design-system.css";
import "../theme/auth.css";
import "../theme/phone.css";
import "../theme/touch.css";
import "../theme/settings.css";
import "../theme/record-layout.css";
import { textingSetupAccess } from "../../supabase/functions/_shared/crm-access.mjs";
import { SETTINGS_ROUTES, SettingsFrame, SettingsHome, isSavedToast, settingsLabel } from "../settings-shell";
import { PageHead } from "../theme/ui";
import FeatureSettings from "../feature-settings";
import {
  DEFAULT_FEATURES,
  NAV_ITEMS,
  featuresFrom,
  menuFor,
  screenAvailable,
  tabsFor,
  type BusinessFeatures,
} from "../business-features";
import { useTopSubpage } from "../nav-stack";
import { CustomerFieldSettings } from "../customer-profile";
import { ToastStack, useToasts } from "../toast";

// The menu lives in business-features.ts: which screens show depends on
// whether the company sells service plans, one-time jobs or both.
const NAV = NAV_ITEMS;

const SETTINGS_SECTIONS = new Set(SETTINGS_ROUTES),
  ADMIN_SECTIONS = new Set([
    ...NAV.map(({ route }) => route),
    ...SETTINGS_SECTIONS,
  ]),
  ADMIN_PAGE_KEY = "rewash:admin-page";
// The old one long Price book page is now five settings pages.
const PRICE_BOOK_PARTS: Record<string, PriceBookPart> = {
  "Price Book": "services",
  Measuring: "measuring",
  "Sales Defaults": "sales",
  "Follow-ups": "followups",
};


// Each screen gets its own address (#members, #price-book …) so the phone's
// back button and swipe-back move between screens instead of leaving the app.
const SLUG_TO_SECTION = new Map([
  ...[...ADMIN_SECTIONS].map((name) => [sectionSlug(name), name] as [string, string]),
  // Old links to the standard plan's Settings pages open Plans.
  ["templates", "Plans"],
  ["plan-pricing", "Plans"],
  // The CEO dashboard is now the Reports overview.
  ["ceo", "Reports"],
]);
const sectionUrl = (name: string) =>
  `${window.location.pathname}${window.location.search}${name === "Dashboard" ? "" : `#${sectionSlug(name)}`}`;

export default function AdminPage() {
  useTableLabels();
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
    toasts = useToasts(),
    [section, setSection] = useState(() => {
      if (typeof window === "undefined") return "Dashboard";
      const linked = SLUG_TO_SECTION.get(window.location.hash.slice(1));
      if (linked) return linked;
      const saved = sessionStorage.getItem(ADMIN_PAGE_KEY);
      return saved && ADMIN_SECTIONS.has(saved) ? saved : "Dashboard";
    }),
    [history, setHistory] = useState<string[]>([]),
    [menu, setMenu] = useState(false),
    [quickOpen, setQuickOpen] = useState(false),
    // iPhone Duo side menu folded into one bubble (remembered on this device).
    [railFolded, setRailFolded] = useState(() => {
      try {
        return typeof window !== "undefined" && localStorage.getItem("rewash:duo-rail-folded") === "1";
      } catch {
        return false;
      }
    }),
    [scrolled, setScrolled] = useState(false),
    [brand, setBrand] = useState<TenantBrand>(FALLBACK_BRAND),
    [brandLoading, setBrandLoading] = useState(false),
    [crm, setCrm] = useState<CrmState | null>(null),
    [features, setFeatures] = useState<BusinessFeatures>(DEFAULT_FEATURES);
  // Inside the iPhone app, Apple's rules don't allow buying the ReWash Club
  // subscription (a digital service) outside in-app purchase, so the app only
  // shows billing status, with no buttons that lead to Stripe.
  const nativeApp = useIsNativeApp();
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
    // The platform owner opened another company in a different tab. Every tab
    // shares one login, so this tab now acts for that company too. Start this
    // tab over so nothing on screen (an open form, a list) belongs to the old
    // company while saves go to the new one.
    const previousOrg = brandLoadedFor.current.split(":")[2] || "";
    const nextOrg = String(session.user.app_metadata?.organization_id || "");
    if (brandLoadedFor.current && previousOrg && nextOrg && previousOrg !== nextOrg) {
      try {
        sessionStorage.setItem("rewash:company-switched", "1");
      } catch {
        // only used for the notice after the reload
      }
      window.location.reload();
      return;
    }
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
      // The company's time zone, before any screen shows a date. Before the
      // time zone column exists this fails and Eastern stays.
      const { data: zoneRow } = await supabase.from("organizations").select("time_zone").eq("id", organizationId).maybeSingle();
      setCompanyTimeZone((zoneRow as { time_zone?: string } | null)?.time_zone);
      if (data) setBrand(data as TenantBrand);
      markStaffDevice(organizationId);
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
  // What this company sells (plans, one-time jobs or both) and which screens
  // it hid. Loaded on its own so that, before the database update is run, the
  // app simply shows everything.
  useEffect(() => {
    if (!brand.id) return;
    let alive = true;
    void supabase
      .from("organizations")
      .select("offers_plans,offers_one_time,hidden_screens")
      .eq("id", brand.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (alive) setFeatures(error ? DEFAULT_FEATURES : featuresFrom(data));
      });
    return () => {
      alive = false;
    };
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
  // A "saved" toast while on a settings page hides that page's save bar.
  const [settingsSaved, setSettingsSaved] = useState(0);
  const showToast = (message: string) => {
    if (isSavedToast(message)) setSettingsSaved((n) => n + 1);
    toasts.push(message);
  };
  useEffect(() => {
    try {
      if (sessionStorage.getItem("rewash:company-switched") !== "1") return;
      sessionStorage.removeItem("rewash:company-switched");
    } catch {
      return;
    }
    toasts.push("You opened another company in a different tab, so this tab switched to it too.", "info", 6000);
  }, []);
  // Where each screen was scrolled to, so going back lands where you left off.
  const scrollMemory = useRef<Record<string, number>>({});
  const subpage = useTopSubpage();
  const pendingScroll = useRef<number | null>(null);
  const sectionRef = useRef(section);
  useEffect(() => {
    // Back from Stripe's company signup or Checkout/billing portal, or a link to a screen.
    // The first screen already came from the address (#payments, #billing …).
    const linked = SLUG_TO_SECTION.get(window.location.hash.slice(1));
    const saved = linked || sessionStorage.getItem(ADMIN_PAGE_KEY) || "Dashboard";
    const current = ADMIN_SECTIONS.has(saved) ? saved : "Dashboard";
    // Leave sign-in links (#access_token=…) alone; Supabase reads and clears them.
    const foreignHash = window.location.hash.length > 1 && !linked;
    window.history.replaceState(
      { ...(window.history.state || {}), rwSection: current },
      "",
      foreignHash ? undefined : sectionUrl(current),
    );
    const onPop = (event: PopStateEvent) => {
      const target = event.state?.rwSection;
      if (typeof target !== "string" || !ADMIN_SECTIONS.has(target)) return;
      scrollMemory.current[sectionRef.current] = window.scrollY;
      setSection(target);
      setHistory((list) => list.slice(0, -1));
      pendingScroll.current = scrollMemory.current[target] ?? 0;
      setMenu(false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    sectionRef.current = section;
    sessionStorage.setItem(ADMIN_PAGE_KEY, section);
    // New screen starts at the top; a screen you went back to returns to where
    // you were once its list has loaded.
    const target = pendingScroll.current ?? 0;
    pendingScroll.current = null;
    window.scrollTo(0, target);
    if (!target) return;
    const timers = [120, 350, 800].map((ms) =>
      setTimeout(() => {
        if (Math.abs(window.scrollY - target) > 4) window.scrollTo(0, target);
      }, ms),
    );
    return () => timers.forEach(clearTimeout);
  }, [section]);
  useEffect(() => {
    // A screen this company turned off (or hid) opens the Dashboard instead.
    if (!screenAvailable(section, features)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSection("Dashboard");
      window.history.replaceState({ rwSection: "Dashboard" }, "", sectionUrl("Dashboard"));
    }
  }, [section, features]);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  // Recently viewed records are kept per company.
  setRecentOrganization(brand.id);
  const go = (to: string) => {
    // The standard plan's prices and visits moved from Settings into Plans.
    const name = to === "Templates" || to === "Plan Pricing" ? "Plans" : to;
    setMenu(false);
    setQuickOpen(false);
    if (name === section && subpage) {
      // Tapping the tab you're on closes a member page opened on top of it.
      subpage.close();
      return;
    }
    if (name === section) {
      // Tapping the screen you're on scrolls back to the top, like a phone app.
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    scrollMemory.current[section] = window.scrollY;
    pendingScroll.current = 0;
    setHistory((current) => [...current, section].slice(-12));
    setSection(name);
    window.history.pushState({ rwSection: name }, "", sectionUrl(name));
  };
  const backTo = history.at(-1) || "Dashboard";
  const backLabel =
    backTo === "Dashboard" ? "Home" : NAV.find(({ route }) => route === backTo)?.label || settingsLabel(backTo) || backTo;
  const goBack = () => {
    setMenu(false);
    // Use the real history so the browser's own back and ours stay in step.
    if (history.length && window.history.state?.rwSection) {
      window.history.back();
      return;
    }
    const previous = history.at(-1) || "Dashboard";
    setHistory((current) => current.slice(0, -1));
    setSection(previous);
    window.history.replaceState({ rwSection: previous }, "", sectionUrl(previous));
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
  const settingsPage = section;
  const settingsContent =
    settingsPage === "Menu" ? (
      <FeatureSettings
        // Remount once the saved choices load, so the form never starts from the defaults.
        key={JSON.stringify(features)}
        organizationId={brand.id}
        features={features}
        onChange={setFeatures}
        showToast={showToast}
      />
    ) : PRICE_BOOK_PARTS[settingsPage] ? (
      <ServiceLibrary
        key={settingsPage}
        organizationId={brand.id}
        showToast={showToast}
        onChange={() => {}}
        part={PRICE_BOOK_PARTS[settingsPage]}
      />
    ) : settingsPage === "Login" ? (
      <WorkspaceSettings organizationId={brand.id} showToast={showToast} part="login" />
    ) : settingsPage === "Team" ? (
      <TeamSettings organizationId={brand.id} showToast={showToast} />
    ) : settingsPage === "Notifications" ? (
      <NotificationSettings
        organizationId={brand.id}
        userId={session.user.id}
        showToast={showToast}
      />
    ) : settingsPage === "Customer fields" ? (
      <CustomerFieldSettings organizationId={brand.id} showToast={showToast} />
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
        crm={crm}
        onBilling={() => go("Billing")}
      />
    ) : (
      <WorkspaceSettings
        organizationId={brand.id}
        showToast={showToast}
        onBrandChange={setBrand}
        part="brand"
      />
    );
  const openSetting = (route: string, find?: string) => {
    if (find) sessionStorage.setItem("rewash:settings-find", find);
    go(route);
  };
  const settings =
    settingsPage === "Settings" ? (
      <SettingsHome features={features} go={openSetting} />
    ) : (
      <SettingsFrame page={settingsPage} features={features} go={openSetting} savedTick={settingsSaved}>
        {settingsContent}
      </SettingsFrame>
    );
  // Unpaid or trial over: the admin can only reach Billing. The platform owner
  // can still open the workspace to help.
  const locked = Boolean(crm?.access.locked && !crm.platform_owner);
  // Why a new texting number can't be set up yet, shown where texts are sent.
  const textingGate = crm && !crm.platform_owner ? textingSetupAccess(crm.access) : null;
  const textingLock = textingGate && !textingGate.ok ? textingGate : null;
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
                ? `Your free trial ends in ${crm.access.days_left} day${crm.access.days_left === 1 ? "" : "s"}.${nativeApp ? "" : " Choose a plan to keep your workspace running."}`
                : `Your free trial ends today.${nativeApp ? "" : " Choose a plan to keep your workspace running."}`}
        </span>
        {!nativeApp && (
          <button className="ds-btn ds-btn-sm" onClick={() => go("Billing")}>
            {crm.access.state === "grace" ? "Update card" : "Go to billing"}
          </button>
        )}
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
        features={features}
        navigate={go}
        showToast={showToast}
        onBrandChange={setBrand}
      />
    ) : SETTINGS_SECTIONS.has(section) ? (
      settings
    ) : section === "Dashboard" ? (
      <AdminDashboard
        organizationId={brand.id}
        features={features}
        navigate={go}
        programName={brand.program_name}
        companyName={brand.name}
      />
    ) : section === "Reports" ? (
      <Reports
        organizationId={brand.id}
        features={features}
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
        navigate={go}
        textingLock={textingLock}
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
    ) : section === "Plans" ? (
      <PlansAdmin
        organizationId={brand.id}
        programName={brand.program_name}
        showToast={showToast}
        navigate={go}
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
    ) : section === "Tasks" ? (
      <TasksAdmin organizationId={brand.id} showToast={showToast} navigate={go} />
    ) : section === "Customers" ? (
      <CustomersAdmin organizationId={brand.id} showToast={showToast} navigate={go} />
    ) : section === "Estimates" ? (
      <EstimatesAdmin organizationId={brand.id} showToast={showToast} navigate={go} programName={brand.program_name} />
    ) : section === "Jobs" ? (
      <JobsAdmin organizationId={brand.id} showToast={showToast} navigate={go} />
    ) : section === "Invoices" ? (
      <InvoicesAdmin organizationId={brand.id} showToast={showToast} navigate={go} />
    ) : section === "Leads" ? (
      <LeadsAdmin organizationId={brand.id} portalSlug={brand.slug} companyName={brand.name} features={features} showToast={showToast} navigate={go} />
    ) : section === "Automations" ? (
      <AutomationsAdmin organizationId={brand.id} portalSlug={brand.slug} companyName={brand.name} showToast={showToast} navigate={go} />
    ) : section === "Reviews" ? (
      <ReviewsAdmin organizationId={brand.id} portalSlug={brand.slug} companyName={brand.name} showToast={showToast} navigate={go} />
    ) : section === "Campaigns" ? (
      <CampaignsAdmin organizationId={brand.id} companyName={brand.name} showToast={showToast} navigate={go} textingLock={textingLock} />
    ) : section === "Upcoming Payments" ? (
      <UpcomingPayments organizationId={brand.id} showToast={showToast} navigate={go} features={features} />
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
  const visibleNav = menuFor(features, Boolean(brand.onboarding_completed_at));
  const groups = [...new Set(visibleNav.map((item) => item.group))];
  // Phone tab bar: the screens people open most. Everything else is under More.
  const TABS = tabsFor(features);
  const TAB_ROUTES = new Set<string>(TABS.map(({ route }) => route));
  const isActive = (route: string) =>
    section === route ||
    (route === "Settings" && SETTINGS_SECTIONS.has(section));
  const links = (
    <nav aria-label="Admin">
      {groups.map((group) => (
        <div className="ds-nav-group" key={group}>
          {group !== "Account" && <div className="nav-label">{group}</div>}
          {visibleNav
            .filter((item) => item.group === group)
            .map(({ route, label, icon }) => (
              <button
                key={route}
                className={`nav-item admin-link${isActive(route) ? " active" : ""}${TAB_ROUTES.has(route) ? " is-tab" : ""}`}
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
        <header className={`topbar ds-topbar${scrolled ? " is-scrolled" : ""}${TAB_ROUTES.has(section) && !subpage ? "" : " has-back"}`}>
          <button
            className="admin-menu-button"
            aria-label="Open admin navigation"
            aria-expanded={menu}
            onClick={() => setMenu(true)}
          >
            <Icon name="menu" size={20} />
          </button>
          {(subpage || !TAB_ROUTES.has(section)) && (
            // Every screen below the tabs, and every page opened on top of a
            // screen (a member, say), gets a labeled back button like an
            // iPhone app: it names where it goes, or Home when the app opened
            // straight onto this screen. The main tabs never show one.
            <button
              className="ds-phone-back"
              onClick={subpage ? subpage.close : goBack}
              aria-label={`Back to ${subpage ? subpage.label : backLabel}`}
            >
              <Icon name="back" size={22} />
              <span>{subpage ? subpage.label : backLabel}</span>
            </button>
          )}
          <div className="mobile-brand">
            {brand.logo_url ? (
              <img src={brand.logo_url} alt="" />
            ) : (
              <div className="ds-brand-mark">{initials(brand.name)}</div>
            )}
            <strong>{NAV.find(({ route }) => route === section)?.label || settingsLabel(section) || section}</strong>
          </div>
          {section !== "Dashboard" && (
            <button className="ds-back" onClick={goBack}>
              <Icon name="back" size={16} /> Back
            </button>
          )}
          <div className="top-actions">
            {!locked && (<>
            <GlobalSearch organizationId={brand.id} features={features} navigate={go} section={section} />
            <AdminNotificationBell
              organizationId={brand.id}
              userId={session.user.id}
              navigate={go}
            />
            {/* One "New" button opens the quick-create list (phones use the
                round + beside the tab bar instead). */}
            <button
              className="ds-btn ds-btn-primary rw-quick-top"
              onClick={() => {
                setQuickOpen(!quickOpen);
                setMenu(false);
              }}
              aria-expanded={quickOpen}
              aria-haspopup="menu"
            >
              <Icon name="plus" size={16} /> New
            </button>
            </>)}
          </div>
        </header>
        <div className="page">
          {billingBanner}
          <div className="ds-view" key={section}>
            {content}
          </div>
          {!locked && <RescheduleHost organizationId={brand.id} showToast={showToast} />}
        </div>
      </section>
      {!locked && (
        <nav className={`ds-tabbar${railFolded ? " is-folded" : ""}`} aria-label="Main">
          {TABS.map(({ route, label, icon }) => (
            <button
              key={route}
              className={isActive(route) && !menu ? "active" : undefined}
              aria-current={isActive(route) ? "page" : undefined}
              onClick={() => go(route)}
            >
              <Icon name={icon} size={22} />
              <span>{label}</span>
            </button>
          ))}
          <button
            className={menu || !TAB_ROUTES.has(section) ? "active" : undefined}
            aria-expanded={menu}
            aria-label="More screens"
            onClick={() => setMenu((open) => !open)}
          >
            <Icon name="more" size={22} />
            <span>More</span>
          </button>
          {/* Only shows on the iPhone Duo's side menu (phone.css): folds the
              menu into one bubble so it stops covering the page, and opens
              it again. */}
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
      )}
      {!locked && (
        <QuickCreate
          open={quickOpen}
          setOpen={(next) => {
            setQuickOpen(next);
            if (next) setMenu(false);
          }}
          features={features}
          organizationId={brand.id}
          navigate={go}
          section={section}
        />
      )}
      <ToastStack toasts={toasts} />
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
