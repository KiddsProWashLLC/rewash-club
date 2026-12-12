// What a company sells (service plans, one-time jobs or both) and which
// screens it has hidden. Drives the admin menu, the phone tab bar, the top
// buttons and the setup checklist. Pure, so it can be tested with node --test.

export type BusinessFeatures = {
  /** Sells recurring service plans (members, agreements, visits). */
  plans: boolean;
  /** Sells one-time jobs (customers, estimates, jobs, invoices). */
  oneTime: boolean;
  /** Screens this company chose to hide from the menu. */
  hidden: string[];
};

export const DEFAULT_FEATURES: BusinessFeatures = { plans: true, oneTime: true, hidden: [] };

export type NavGroup = "Workspace" | "Service plans" | "One-time jobs" | "Account";
/** Which kind of work a screen belongs to. "shared" screens show for everyone. */
export type NavKind = "shared" | "plans" | "oneTime";
export type NavItem = {
  route: string;
  label: string;
  icon: string;
  group: NavGroup;
  kind: NavKind;
  /** Can't be hidden: every company needs it. */
  fixed?: boolean;
  help: string;
};

export const NAV_ITEMS: NavItem[] = [
  { route: "Getting Started", label: "Getting started", icon: "start", group: "Workspace", kind: "shared", fixed: true, help: "Your setup checklist." },
  { route: "Dashboard", label: "Dashboard", icon: "dashboard", group: "Workspace", kind: "shared", fixed: true, help: "Your home screen." },
  { route: "Reports", label: "Reports", icon: "chart", group: "Workspace", kind: "shared", help: "Your numbers: an overview with goals, plus money, plans, sales, leads, team and customer reports." },
  { route: "Today", label: "Today", icon: "today", group: "Workspace", kind: "shared", help: "Today's visits and jobs." },
  { route: "Schedule", label: "Schedule", icon: "calendar", group: "Workspace", kind: "shared", help: "Calendar of visits and jobs." },
  { route: "Inbox", label: "Inbox", icon: "inbox", group: "Workspace", kind: "shared", help: "Texts with customers." },
  { route: "Tasks", label: "Tasks", icon: "task", group: "Workspace", kind: "shared", help: "To-dos and reminders for you and your team." },
  { route: "Leads", label: "Leads", icon: "funnel", group: "Workspace", kind: "shared", help: "Quote requests from your website or Facebook, and people to follow up with." },
  { route: "Automations", label: "Automations", icon: "bolt", group: "Workspace", kind: "shared", help: "Texts, emails and follow-ups that run on their own when a lead comes in or a job changes." },
  { route: "Reviews", label: "Reviews", icon: "star", group: "Workspace", kind: "shared", help: "Ask customers for Google reviews on their own, read private feedback and answer reviews." },
  { route: "Campaigns", label: "Campaigns", icon: "megaphone", group: "Workspace", kind: "shared", help: "Text blasts and email deals to customers who opted in." },
  { route: "Upcoming Payments", label: "Upcoming payments", icon: "money", group: "Workspace", kind: "shared", help: "When money is coming in from saved cards and invoices." },
  { route: "Members", label: "Members", icon: "members", group: "Service plans", kind: "plans", help: "People on a service plan." },
  { route: "Plans", label: "Plans", icon: "sparkle", group: "Service plans", kind: "plans", help: "The service plans you sell." },
  { route: "Agreements", label: "Agreements", icon: "agreement", group: "Service plans", kind: "plans", help: "Plan agreements sent and signed." },
  { route: "Visits", label: "Visits & services", icon: "drop", group: "Service plans", kind: "plans", help: "Each member's plan visits." },
  { route: "Operations", label: "Touch-ups", icon: "wrench", group: "Service plans", kind: "plans", help: "Free touch-ups members request." },
  { route: "Home Health", label: "Home health", icon: "heart", group: "Service plans", kind: "plans", help: "Home condition reports for members." },
  { route: "Customers", label: "Customers", icon: "user", group: "One-time jobs", kind: "oneTime", help: "People you do one-time work for." },
  { route: "Estimates", label: "Estimates", icon: "clipboard", group: "One-time jobs", kind: "oneTime", help: "Quotes you send." },
  { route: "Jobs", label: "Jobs", icon: "briefcase", group: "One-time jobs", kind: "oneTime", help: "One-time jobs to do." },
  { route: "Invoices", label: "Invoices", icon: "receipt", group: "One-time jobs", kind: "oneTime", help: "Bills for one-time work." },
  { route: "Settings", label: "Settings", icon: "settings", group: "Account", kind: "shared", fixed: true, help: "Company settings." },
];

/** Read the saved columns on organizations; anything missing means "both, nothing hidden". */
export function featuresFrom(row: Record<string, unknown> | null | undefined): BusinessFeatures {
  if (!row) return { ...DEFAULT_FEATURES };
  const plans = row.offers_plans !== false;
  const oneTime = row.offers_one_time !== false;
  // "CEO" was the Reports screen's old name.
  const hidden = Array.isArray(row.hidden_screens) ? row.hidden_screens.map((s) => (String(s) === "CEO" ? "Reports" : String(s))) : [];
  // A company has to sell something; if both got turned off, show both.
  if (!plans && !oneTime) return { plans: true, oneTime: true, hidden };
  return { plans, oneTime, hidden };
}

export function kindOn(kind: NavKind, features: BusinessFeatures): boolean {
  return kind === "shared" || (kind === "plans" ? features.plans : features.oneTime);
}

/** Can this company open this screen at all (its kind of work is turned on and it isn't hidden)? */
export function screenAvailable(route: string, features: BusinessFeatures): boolean {
  const item = NAV_ITEMS.find((entry) => entry.route === route);
  if (!item) return true; // settings sub-pages etc.
  if (!kindOn(item.kind, features)) return false;
  return item.fixed || !features.hidden.includes(route);
}

/** The menu for this company, in order. */
export function menuFor(features: BusinessFeatures, setupDone: boolean): NavItem[] {
  return NAV_ITEMS.filter(
    (item) =>
      (item.route !== "Getting Started" || !setupDone) && screenAvailable(item.route, features),
  );
}

/** Phone tab bar: Home, Schedule, Inbox, then Members (plans) or Customers (one-time only). */
export function tabsFor(features: BusinessFeatures): { route: string; label: string; icon: string }[] {
  const tabs = [
    { route: "Dashboard", label: "Home", icon: "dashboard" },
    { route: "Schedule", label: "Schedule", icon: "calendar" },
    { route: "Inbox", label: "Inbox", icon: "inbox" },
  ];
  const people =
    features.plans && screenAvailable("Members", features)
      ? { route: "Members", label: "Members", icon: "members" }
      : features.oneTime && screenAvailable("Customers", features)
        ? { route: "Customers", label: "Customers", icon: "user" }
        : null;
  if (people) tabs.push(people);
  return tabs.filter((tab) => screenAvailable(tab.route, features));
}

// Quick-create (+) list, used by app/quick-create.tsx.
export type QuickItem = {
  key: string;
  label: string;
  icon: string;
  section: string;
  /** Needs a member picked first (touch-ups belong to a member). */
  pickMember?: boolean;
  tab?: string;
};

/**
 * What this company can create, top to bottom. People come last so they sit
 * nearest the + button (and the thumb). Pure, so it can be tested.
 */
export function quickItemsFor(features: BusinessFeatures): QuickItem[] {
  const all: (QuickItem & { when: boolean })[] = [
    { key: "touchup", label: "Touch-up", icon: "wrench", section: "Members", tab: "Touch-Ups", pickMember: true, when: features.plans && screenAvailable("Operations", features) && screenAvailable("Members", features) },
    { key: "agreement", label: "Plan agreement", icon: "agreement", section: "Agreements", when: features.plans && screenAvailable("Agreements", features) },
    { key: "invoice", label: "Invoice", icon: "receipt", section: "Invoices", when: features.oneTime && screenAvailable("Invoices", features) },
    { key: "job", label: "Job", icon: "briefcase", section: "Jobs", when: features.oneTime && screenAvailable("Jobs", features) },
    { key: "estimate", label: "Estimate", icon: "clipboard", section: "Estimates", when: features.oneTime && screenAvailable("Estimates", features) },
    { key: "task", label: "Task", icon: "task", section: "Tasks", when: screenAvailable("Tasks", features) },
    { key: "lead", label: "Lead", icon: "funnel", section: "Leads", when: screenAvailable("Leads", features) },
    { key: "customer", label: "Customer", icon: "user", section: "Customers", when: features.oneTime && screenAvailable("Customers", features) },
    { key: "member", label: "Member", icon: "members", section: "Members", when: features.plans && screenAvailable("Members", features) },
  ];
  return all
    .filter((item) => item.when)
    .map((item) => ({ key: item.key, label: item.label, icon: item.icon, section: item.section, pickMember: item.pickMember, tab: item.tab }));
}

/** Short summary for settings: "Service plans and one-time jobs". */
export function sellsLabel(features: BusinessFeatures): string {
  if (features.plans && features.oneTime) return "Service plans and one-time jobs";
  return features.plans ? "Service plans only" : "One-time jobs only";
}
