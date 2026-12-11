"use client";
// Settings home, side menu, search and the save bar that only shows once
// something changed. Each settings screen keeps its own route (#price-book …)
// and its own save logic; this file only decides where things live.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "./theme/icons";
import type { BusinessFeatures } from "./business-features";

export type SettingsLink = {
  route: string;
  label: string;
  blurb: string;
  /** Words people might search for that live on this screen. */
  keywords: string;
  /** Opens another admin screen instead of a settings page. */
  external?: boolean;
  show?: (features: BusinessFeatures) => boolean;
};
export type SettingsGroup = { id: string; label: string; icon: string; blurb: string; pages: SettingsLink[] };

const plans = (f: BusinessFeatures) => Boolean(f.plans);

export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    id: "company",
    label: "Company",
    icon: "home",
    blurb: "Your name, logo, colors and what you sell.",
    pages: [
      { route: "Workspace", label: "Company & brand", blurb: "Your company name, plan name, logo, colors and time zone. Members see these, never ReWash Club.", keywords: "company name service plan name program support email custom domain time zone logo colors primary accent brand" },
      { route: "Menu", label: "What you sell", blurb: "Turn service plans and one-time jobs on or off, and hide screens you don't use.", keywords: "menu features service plans one-time jobs hide screens sidebar" },
      { route: "Login", label: "Your login", blurb: "Change the password you use to sign in.", keywords: "password sign in login account email" },
    ],
  },
  {
    id: "sales",
    label: "Sales & pricing",
    icon: "receipt",
    blurb: "Price book, estimates, invoices, measuring and follow-ups.",
    pages: [
      { route: "Price Book", label: "Price book", blurb: "The services you sell and their prices. Estimates, jobs, invoices and plans pull from here.", keywords: "services prices price per square foot linear foot flat price minimum charge category sales tax add a service" },
      { route: "Sales Defaults", label: "Estimates & invoices", blurb: "Defaults every new estimate and invoice starts with.", keywords: "estimates good for days invoices due deposit card fee sales tax plan discount plan payments note terms send invoice automatically" },
      { route: "Measuring", label: "Measuring", blurb: "What your team can measure on the satellite photo of a house.", keywords: "measure satellite area square feet line driveway patio fence gutters" },
      { route: "Follow-ups", label: "Follow-ups", blurb: "Automatic nudges for estimates nobody answered and invoices past due.", keywords: "follow ups reminders estimates nobody answered invoices past due overdue send at time" },
    ],
  },
  {
    id: "plans",
    label: "Service plans",
    icon: "sparkle",
    blurb: "Plan prices by home size and what every plan includes.",
    pages: [
      { route: "Plan Pricing", label: "Plan prices", blurb: "Monthly plan prices by home size, the first payment and what the plan includes.", keywords: "home size square feet monthly price first payment one-time value plan includes chart", show: plans },
      { route: "Templates", label: "Service templates", blurb: "Visits, member benefits, home health areas and default agreement terms for new plans.", keywords: "visits checklist member benefits touch-ups home health areas agreement terms template", show: plans },
    ],
  },
  {
    id: "customers",
    label: "Customers",
    icon: "user",
    blurb: "Lead sources and the details you keep on each customer.",
    pages: [
      { route: "Customer fields", label: "Customer details", blurb: "Lead sources and the fields you keep on each customer.", keywords: "lead sources customer fields tags how did you hear referral" },
    ],
  },
  {
    id: "messaging",
    label: "Texting & email",
    icon: "chat",
    blurb: "Your business number, carrier approval and customer texts.",
    pages: [
      { route: "Communications", label: "Texting number", blurb: "Your business texting number, carrier registration and email sender.", keywords: "texting number phone a2p carrier registration twilio sms email sender messaging" },
      { route: "Customer alerts", label: "Customer texts & emails", blurb: "Which reminders and updates customers get, by text or email.", keywords: "customer alerts visit reminders updates notifications texts emails day before on the way" },
    ],
  },
  {
    id: "team",
    label: "Team",
    icon: "members",
    blurb: "Technicians, logins and who gets alerts.",
    pages: [
      { route: "Team", label: "Team members", blurb: "Add technicians, give them a login and choose what they can see.", keywords: "technicians team members logins invite color crew" },
      { route: "Notifications", label: "Team alerts", blurb: "Who gets told about new leads, signed agreements, payments and more.", keywords: "notifications team alerts bell email text new lead payment failed" },
    ],
  },
  {
    id: "payments",
    label: "Payments",
    icon: "money",
    blurb: "Take cards and get paid into your own Stripe account.",
    pages: [
      { route: "Payments", label: "Card payments", blurb: "Connect Stripe so customers can pay by card. Money goes straight to your account.", keywords: "stripe card payments connect payouts bank" },
    ],
  },
  {
    id: "automations",
    label: "Automations",
    icon: "bolt",
    blurb: "Texts and emails that run on their own.",
    pages: [
      { route: "Automations", label: "Automations", blurb: "Texts, emails and follow-ups that run when a lead comes in or a job changes.", keywords: "automations workflows facebook lead ads website lead link speed to lead", external: true },
      { route: "Campaigns", label: "Campaigns", blurb: "Text blasts and email deals to customers who opted in.", keywords: "campaigns text blast email deals marketing", external: true },
    ],
  },
  {
    id: "billing",
    label: "Billing",
    icon: "clipboard",
    blurb: "Your ReWash Club plan, card and receipts.",
    pages: [
      { route: "Billing", label: "Your plan & billing", blurb: "Your ReWash Club subscription, the card on file and receipts.", keywords: "billing subscription plan trial card receipts invoice rewash club" },
    ],
  },
];

/** Every settings page route, including the bare "Settings" home. */
export const SETTINGS_ROUTES = [
  "Settings",
  ...SETTINGS_GROUPS.flatMap((g) => g.pages.filter((p) => !p.external).map((p) => p.route)),
];
export const settingsLabel = (route: string) =>
  route === "Settings" ? "Settings" : SETTINGS_GROUPS.flatMap((g) => g.pages).find((p) => p.route === route)?.label;

const visibleGroups = (features: BusinessFeatures) =>
  SETTINGS_GROUPS.map((g) => ({ ...g, pages: g.pages.filter((p) => !p.show || p.show(features)) })).filter((g) => g.pages.length);

const SUCCESS = /\b(saved|updated|removed|added)\b/i,
  FAILED = /could ?n[o']?t|failed|error|needs/i;
/** True for a toast that means the page's changes were saved. */
export const isSavedToast = (message: string) => SUCCESS.test(message) && !FAILED.test(message);

function SettingsSearch({ features, go }: { features: BusinessFeatures; go: (route: string, find?: string) => void }) {
  const [q, setQ] = useState(""),
    [open, setOpen] = useState(false);
  const results = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return visibleGroups(features)
      .flatMap((g) => g.pages.map((p) => ({ ...p, group: g.label })))
      .map((p) => {
        const hay = `${p.label} ${p.group} ${p.blurb} ${p.keywords}`.toLowerCase();
        const score = words.every((w) => hay.includes(w)) ? (p.label.toLowerCase().includes(words[0]) ? 2 : 1) : 0;
        return { p, score };
      })
      .filter((r) => r.score)
      .sort((a, b) => b.score - a.score)
      .slice(0, 7)
      .map((r) => r.p);
  }, [q, features]);
  const pick = (route: string) => {
    setOpen(false);
    setQ("");
    go(route, q.trim());
  };
  return (
    <div className="st-search" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}>
      <Icon name="search" size={16} />
      <input
        type="search"
        placeholder="Search settings"
        aria-label="Search settings"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && results[0]) pick(results[0].route);
          if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && q.trim() && (
        <div className="st-search-results" role="listbox">
          {results.length ? (
            results.map((r) => (
              <button key={r.route} type="button" role="option" aria-selected="false" onClick={() => pick(r.route)}>
                <b>{r.label}</b>
                <small>
                  {r.group} · {r.blurb}
                </small>
              </button>
            ))
          ) : (
            <p className="st-search-none">No settings match “{q.trim()}”.</p>
          )}
        </div>
      )}
    </div>
  );
}

export function SettingsHome({ features, go }: { features: BusinessFeatures; go: (route: string, find?: string) => void }) {
  return (
    <section className="ds-page admin-settings st-home">
      <header className="ds-page-head">
        <div>
          <h1>Settings</h1>
          <p>Everything about how your company runs in one place.</p>
        </div>
      </header>
      <SettingsSearch features={features} go={go} />
      <div className="st-groups">
        {visibleGroups(features).map((g) => (
          <section className="st-group" key={g.id}>
            <header>
              <span className="st-group-icon">
                <Icon name={g.icon} size={18} />
              </span>
              <div>
                <h2>{g.label}</h2>
                <p>{g.blurb}</p>
              </div>
            </header>
            <div className="st-group-links">
              {g.pages.map((p) => (
                <button key={p.route} type="button" onClick={() => go(p.route)}>
                  <span>
                    <b>{p.label}</b>
                    <small>{p.blurb}</small>
                  </span>
                  <Icon name="chevron" size={16} />
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}

export function SettingsFrame({
  page,
  features,
  go,
  savedTick,
  children,
}: {
  page: string;
  features: BusinessFeatures;
  go: (route: string, find?: string) => void;
  savedTick: number;
  children: ReactNode;
}) {
  // Changes count for this page until it is left or a save succeeds.
  const key = `${page}:${savedTick}`;
  const [dirtyKey, setDirtyKey] = useState("");
  const dirty = dirtyKey === key;
  const setDirty = (on: boolean) => setDirtyKey(on ? key : "");
  const content = useRef<HTMLDivElement>(null);
  const groups = visibleGroups(features);
  const group = groups.find((g) => g.pages.some((p) => p.route === page));
  const link = group?.pages.find((p) => p.route === page);
  // A search result scrolls to the card or field it matched.
  useEffect(() => {
    const find = sessionStorage.getItem("rewash:settings-find");
    if (!find) return;
    sessionStorage.removeItem("rewash:settings-find");
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    let tries = 0;
    const timer = window.setInterval(() => {
      const root = content.current;
      const hit = root
        ? [...root.querySelectorAll<HTMLElement>("h2, h3, .ds-field, .ds-check, label")].find((el) => {
            const own = (el.firstChild?.textContent || el.textContent || "").toLowerCase();
            return words.every((w) => own.includes(w));
          })
        : undefined;
      if (hit || ++tries > 20) {
        window.clearInterval(timer);
        if (!hit) return;
        hit.scrollIntoView({ behavior: "smooth", block: "center" });
        hit.classList.add("st-flash");
        window.setTimeout(() => hit.classList.remove("st-flash"), 2200);
      }
    }, 150);
    return () => window.clearInterval(timer);
  }, [page]);
  // Any typing, picking or tapping inside a page counts as a change; the
  // page's own Save button then shows in a bar pinned to the bottom.
  const touched = (target: EventTarget | null) => {
    const el = target as HTMLElement | null;
    if (!el || dirty) return;
    if (el.closest(".st-savebar")) return;
    if (el.matches("input, select, textarea") || el.closest("button, [role=switch], label")) setDirty(true);
  };
  return (
    <section className={`ds-page admin-settings st-page${link?.route ? ` st-page-${link.route.toLowerCase().replace(/[^a-z]+/g, "-")}` : ""}`}>
      <aside className="st-menu" aria-label="Settings menu">
        <SettingsSearch features={features} go={go} />
        <button type="button" className={`st-menu-home${page === "Settings" ? " active" : ""}`} onClick={() => go("Settings")}>
          <Icon name="dashboard" size={16} /> All settings
        </button>
        {groups.map((g) => (
          <div className="st-menu-group" key={g.id}>
            <div className="st-menu-label">{g.label}</div>
            {g.pages.map((p) => (
              <button
                key={p.route}
                type="button"
                className={p.route === page ? "active" : ""}
                aria-current={p.route === page ? "page" : undefined}
                onClick={() => go(p.route)}
              >
                {p.label}
                {p.external && <Icon name="chevron" size={14} />}
              </button>
            ))}
          </div>
        ))}
      </aside>
      <div
        className="st-content"
        ref={content}
        data-dirty={dirty ? "" : undefined}
        onInputCapture={(e) => touched(e.target)}
        onChangeCapture={(e) => touched(e.target)}
        onClickCapture={(e) => touched(e.target)}
      >
        <header className="ds-page-head st-head">
          <div>
            {group && <span className="st-crumb">{group.label}</span>}
            <h1>{link?.label || page}</h1>
            {link?.blurb && <p>{link.blurb}</p>}
          </div>
        </header>
        {children}
      </div>
    </section>
  );
}
