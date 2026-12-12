"use client";
import { companyTimeZone } from "./company-time.mjs";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// CEO dashboard: business numbers for the owner, goals with progress, and a
// technician scorecard. Each admin picks which cards they see (Customize);
// the choice is saved per person in business_dashboard_layouts.
import { fetchAll } from "./fetch-all";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { Card, Empty, PageHead, StatusPill } from "./theme/ui";
import { estimateValue } from "./one-time-stats";
import { DEFAULT_FEATURES, kindOn, type BusinessFeatures, type NavKind } from "./business-features";
import "./ceo-dashboard.css";
import { isHomeEntry, readLayout, saveLayoutPart } from "./dashboard-layout";

const DAY = 86400000;

type CardId =
  | "goals"
  | "mrr"
  | "collected"
  | "past_due"
  | "members"
  | "churn"
  | "pipeline"
  | "visits"
  | "touchups"
  | "upsell"
  | "referrals"
  | "estimates"
  | "invoices"
  | "jobs"
  | "techs";

// kind: which companies can use the card (see business-features.ts). A company
// that only sells one-time jobs never sees plan cards, and the other way round.
export const CEO_CARDS: { id: CardId; title: string; help: string; kind: NavKind }[] = [
  { id: "goals", title: "Goals", help: "Your targets with progress bars and whether you're on pace.", kind: "shared" },
  { id: "mrr", title: "Monthly recurring revenue", help: "What signed plans bring in per month, with a 6-month trend.", kind: "plans" },
  { id: "collected", title: "Money collected", help: "Plan card payments and paid invoices (card, cash or check marked paid), and failed payments.", kind: "shared" },
  { id: "jobs", title: "One-time jobs", help: "One-time jobs done, money collected for them, your average job and jobs waiting for a date.", kind: "oneTime" },
  { id: "estimates", title: "Estimates", help: "One-time estimates sent, your close rate, open value and how many chose a service plan.", kind: "oneTime" },
  { id: "invoices", title: "Invoices", help: "Unpaid and overdue invoices and one-time money collected.", kind: "oneTime" },
  { id: "past_due", title: "Past-due accounts", help: "Members whose card payment is past due right now.", kind: "plans" },
  { id: "members", title: "Members", help: "Active members and new signed plans in the period.", kind: "plans" },
  { id: "churn", title: "Churn", help: "Members who cancelled in the period, as a percent.", kind: "plans" },
  { id: "pipeline", title: "Sales pipeline", help: "Plans sent, plans signed and your close rate.", kind: "plans" },
  { id: "visits", title: "Visits", help: "Visits done, visits missed and the on-time percent.", kind: "plans" },
  { id: "touchups", title: "Touch-ups", help: "Open touch-up requests and ones finished in the period.", kind: "plans" },
  { id: "upsell", title: "Paid work recommended", help: "Extra paid services your team recommended and their value.", kind: "plans" },
  { id: "referrals", title: "Referrals", help: "Referrals that came in and ones you verified.", kind: "plans" },
  { id: "techs", title: "Technician scorecard", help: "Per technician: visits and jobs done, missed, can't-make-it requests and problems flagged.", kind: "shared" },
];
const ALL_CARDS: CardId[] = CEO_CARDS.map((c) => c.id);
// Cards added after people may have saved a layout. A saved layout without a
// marker gets that marker's cards turned on once, so new cards aren't hidden.
const LATER_CARDS: [string, CardId[]][] = [
  ["v:sales", ["estimates", "invoices"]],
  ["v:jobs", ["jobs"]],
];
// "ceo:saved" tells this page's saved choices apart from a row that only
// holds the home Dashboard's (those entries start with "home:").
const LAYOUT_MARKS = [...LATER_CARDS.map(([mark]) => mark), "ceo:saved"];

// Metrics a goal can track. "now" metrics are a running total (progress is
// measured from where you were when the goal was set); "period" metrics count
// what happens between the goal's start and end dates.
export const GOAL_METRICS: Record<string, { label: string; kind: "now" | "period"; money?: boolean; for?: NavKind }> = {
  active_members: { label: "Active members", kind: "now", for: "plans" },
  mrr: { label: "Monthly recurring revenue", kind: "now", money: true, for: "plans" },
  signed_plans: { label: "New signed plans", kind: "period", for: "plans" },
  collected: { label: "Money collected", kind: "period", money: true },
  one_time_revenue: { label: "One-time money collected", kind: "period", money: true, for: "oneTime" },
  jobs_completed: { label: "One-time jobs done", kind: "period", for: "oneTime" },
  estimates_approved: { label: "Estimates approved", kind: "period", for: "oneTime" },
  visits_completed: { label: "Visits completed", kind: "period", for: "plans" },
  referrals: { label: "Referrals received", kind: "period", for: "plans" },
  upsell: { label: "Paid work recommended ($)", kind: "period", money: true, for: "plans" },
};

const RANGES = [
  ["month", "This month"],
  ["last_month", "Last month"],
  ["quarter", "This quarter"],
  ["year", "This year"],
] as const;
type RangeId = (typeof RANGES)[number][0];

const dayKey = (value?: string | Date | null) =>
  value ? new Date(value).toLocaleDateString("en-CA", { timeZone: companyTimeZone() }) : "";
const keyToDate = (key: string) => new Date(`${key}T12:00:00`);
const addMonths = (key: string, n: number) => {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
};
const monthEnd = (startKey: string) =>
  new Date(Date.parse(`${addMonths(startKey, 1)}T00:00:00Z`) - DAY).toISOString().slice(0, 10);

function rangeFor(id: RangeId, todayKey: string) {
  const [y, m] = todayKey.split("-").map(Number);
  const monthStart = `${todayKey.slice(0, 7)}-01`;
  if (id === "last_month") {
    const start = addMonths(monthStart, -1);
    return { start, end: monthEnd(start), prevStart: addMonths(start, -1), prevEnd: monthEnd(addMonths(start, -1)) };
  }
  if (id === "quarter") {
    const start = `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;
    const end = monthEnd(addMonths(start, 2));
    return { start, end, prevStart: addMonths(start, -3), prevEnd: monthEnd(addMonths(start, -1)) };
  }
  if (id === "year") return { start: `${y}-01-01`, end: `${y}-12-31`, prevStart: `${y - 1}-01-01`, prevEnd: `${y - 1}-12-31` };
  return { start: monthStart, end: monthEnd(monthStart), prevStart: addMonths(monthStart, -1), prevEnd: monthEnd(addMonths(monthStart, -1)) };
}

const money = (n: number, cents = false) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents ? 2 : 0 });
const pct = (n: number) => `${Math.round(n * 100)}%`;
const monthly = (a: any) =>
  Number(a.recurring_amount || 0) *
  (a.billing_frequency === "quarterly" ? 1 / 3 : a.billing_frequency === "semiannual" ? 1 / 6 : a.billing_frequency === "annual" ? 1 / 12 : 1);
const sameName = (a?: string | null, b?: string | null) =>
  !!a && !!b && a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();
const shortDate = (key: string) =>
  keyToDate(key).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

type Data = {
  members: any[];
  agreements: any[];
  visits: any[];
  touchups: any[];
  payments: any[];
  billing: any[];
  referrals: any[];
  requests: any[];
  problems: any[];
  technicians: any[];
  history: any[];
  goals: any[];
  estimates: any[];
  invoices: any[];
  jobs: any[];
};
const EMPTY: Data = {
  members: [], agreements: [], visits: [], touchups: [], payments: [], billing: [],
  referrals: [], requests: [], problems: [], technicians: [], history: [], goals: [],
  estimates: [], invoices: [], jobs: [],
};

export default function CeoDashboard({
  organizationId,
  showToast,
  navigate,
  programName = "Service Plan",
  features = DEFAULT_FEATURES,
  title = "CEO dashboard",
}: {
  organizationId: string;
  showToast: (s: string) => void;
  navigate?: (section: string) => void;
  programName?: string;
  features?: BusinessFeatures;
  /** Shown as the Reports page's Overview. */
  title?: string;
}) {
  // Only the cards (and goal types) that fit what this company sells.
  const DEFAULT_CARDS: CardId[] = CEO_CARDS.filter((c) => kindOn(c.kind, features)).map((c) => c.id);
  const [data, setData] = useState<Data>(EMPTY),
    [loading, setLoading] = useState(true),
    [needsSql, setNeedsSql] = useState(false),
    [range, setRange] = useState<RangeId>("month"),
    [cards, setCards] = useState<CardId[]>(ALL_CARDS),
    [userId, setUserId] = useState(""),
    [customizing, setCustomizing] = useState(false),
    [goalForm, setGoalForm] = useState<any>(null);
  const localKey = `rewash:ceo-cards:${organizationId}`;

  const load = async () => {
    const org = (q: any) => q.eq("organization_id", organizationId);
    const viaMember = (q: any) => q.eq("members.organization_id", organizationId);
    const [m, ag, v, t, pay, bill, ref, req, prob, tech, hist, goals, est, inv, jobs, user] = await Promise.all([
      fetchAll(() => org(db.from("members").select("*")).order("id")),
      fetchAll(() => viaMember(
        db
          .from("service_agreements")
          .select("id,member_id,status,recurring_amount,billing_frequency,sent_at,accepted_at,created_at,members!inner(organization_id,status)"),
      ).order("id")),
      fetchAll(() => viaMember(
        db
          .from("visits")
          .select("id,status,scheduled_start,completed_at,technician_name,members!inner(organization_id)"),
      ).order("id")),
      fetchAll(() => viaMember(db.from("touchup_requests").select("*,members!inner(organization_id)")).order("id")),
      fetchAll(() => org(db.from("payments").select("amount,status,kind,paid_at,created_at")).order("id")),
      fetchAll(() => org(db.from("agreement_billing").select("status,member_id"))),
      fetchAll(() => viaMember(db.from("referrals").select("id,status,created_at,verified_at,members!inner(organization_id)")).order("id")),
      fetchAll(() => org(db.from("schedule_change_requests").select("technician_name,status,created_at"))),
      fetchAll(() => org(db.from("admin_notifications").select("title,created_at").eq("event_type", "tech_problem"))),
      fetchAll(() => org(db.from("technicians").select("id,full_name,active").order("full_name"))),
      fetchAll(() => org(db.from("member_status_history").select("member_id,old_status,new_status,changed_at"))),
      fetchAll(() => org(db.from("business_goals").select("*").is("archived_at", null).order("ends_on"))),
      fetchAll(() => org(db.from("estimates").select("id,status,sent_at,approved_at,declined_at,valid_until,chosen_kind,chosen_total,options,tax_rate")).order("id")),
      fetchAll(() => org(db.from("invoices").select("id,status,total,amount_paid,due_date,paid_at,issued_on")).order("id")),
      fetchAll(() => org(db.from("jobs").select("id,status,scheduled_start,completed_at,total,technician_name")).order("id")),
      db.auth.getUser(),
    ]);
    const uid = user.data.user?.id || "";
    setUserId(uid);
    setNeedsSql(Boolean(goals.error || hist.error));
    setData({
      // One-time customers (no plan) are not members.
      members: (m.data || []).filter((x: any) => x.customer_type !== "one_time"),
      agreements: ag.data || [],
      visits: v.data || [],
      touchups: t.data || [],
      payments: pay.data || [],
      billing: bill.data || [],
      referrals: ref.data || [],
      requests: req.data || [],
      problems: prob.data || [],
      technicians: tech.data || [],
      history: hist.data || [],
      goals: goals.data || [],
      estimates: est.data || [],
      invoices: inv.data || [],
      jobs: jobs.data || [],
    });
    // Which cards this person turned on: saved row first, then this browser.
    let saved: string[] | null = null;
    if (uid) {
      const row = (await readLayout(organizationId, uid))?.filter((entry) => !isHomeEntry(entry));
      // Only count it as saved here if this page's choices were saved.
      if (row && row.some((entry) => LAYOUT_MARKS.includes(entry) || (ALL_CARDS as string[]).includes(entry))) saved = row;
    }
    if (!saved) {
      try {
        saved = JSON.parse(localStorage.getItem(localKey) || "null");
      } catch {
        saved = null;
      }
    }
    if (Array.isArray(saved)) {
      const list = [...saved];
      for (const [mark, added] of LATER_CARDS) if (!saved.includes(mark)) list.push(...added);
      setCards(ALL_CARDS.filter((id) => list.includes(id)));
    }
    setLoading(false);
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);

  const todayKey = dayKey(new Date());
  const r = rangeFor(range, todayKey);
  const inRange = (value: string | null | undefined, start = r.start, end = r.end) => {
    const k = dayKey(value);
    return !!k && k >= start && k <= end;
  };

  // Metric helpers shared by the cards and the goals.
  const calc = useMemo(() => {
    const live = (a: any) => a.status === "accepted" && !["cancelled", "paused"].includes(a.members?.status);
    // Plan revenue as of a past day: plans signed by then, leaving out members
    // who had already cancelled or paused by then (when we know the date).
    const mrrAt = (endKey: string) =>
      data.agreements
        .filter((a) => a.status === "accepted" && dayKey(a.accepted_at || a.created_at) <= endKey)
        .filter((a) => {
          if (!["cancelled", "paused"].includes(a.members?.status)) return true;
          const stopped = data.history.find(
            (h) => h.member_id === a.member_id && ["cancelled", "paused"].includes(h.new_status),
          );
          return stopped ? dayKey(stopped.changed_at) > endKey : false;
        })
        .reduce((s, a) => s + monthly(a), 0);
    const period = (metric: string, start: string, end: string) => {
      const within = (v?: string | null) => {
        const k = dayKey(v);
        return !!k && k >= start && k <= end;
      };
      switch (metric) {
        case "signed_plans":
          return data.agreements.filter((a) => a.status === "accepted" && within(a.accepted_at)).length;
        case "collected":
          return data.payments
            .filter((p) => p.status === "paid" && within(p.paid_at || p.created_at))
            .reduce((s, p) => s + Number(p.amount || 0), 0);
        case "one_time_revenue":
          return data.invoices
            .filter((i) => i.status === "paid" && within(i.paid_at))
            .reduce((s, i) => s + Number(i.amount_paid || i.total || 0), 0);
        case "jobs_completed":
          return data.jobs.filter((j) => j.status === "completed" && within(j.completed_at)).length;
        case "estimates_approved":
          return data.estimates.filter((e) => e.status === "approved" && within(e.approved_at)).length;
        case "visits_completed":
          return data.visits.filter((v) => v.status === "completed" && within(v.completed_at || v.scheduled_start)).length;
        case "referrals":
          return data.referrals.filter((x) => within(x.created_at)).length;
        case "upsell":
          return data.touchups
            .filter((x) => x.status === "paid_service_recommended" && within(x.updated_at || x.created_at))
            .reduce((s, x) => s + Number(x.recommended_price || 0), 0);
        default:
          return 0;
      }
    };
    const now = (metric: string) =>
      metric === "active_members"
        ? data.members.filter((m) => m.status === "active").length
        : metric === "mrr"
          ? data.agreements.filter(live).reduce((s, a) => s + monthly(a), 0)
          : 0;
    return { live, mrrAt, period, now };
  }, [data]);

  const saveCards = async (next: CardId[]) => {
    setCards(next);
    const stored = [...next, ...LAYOUT_MARKS];
    localStorage.setItem(localKey, JSON.stringify(stored));
    if (!userId) return;
    const error = await saveLayoutPart(organizationId, userId, false, stored);
    if (error && !needsSql) showToast(`Your card choices are saved on this device only: ${error}`);
  };

  if (loading) return <div className="admin-dashboard-loading">Loading your business numbers…</div>;

  const rangeLabel = RANGES.find(([id]) => id === range)![1].toLowerCase();
  const prevLabel = range === "year" ? "last year" : range === "quarter" ? "last quarter" : "the month before";
  const delta = (cur: number, prev: number, fmt: (n: number) => string = String) => {
    if (cur === prev) return <span className="ceo-delta">Same as {prevLabel}</span>;
    const up = cur > prev;
    return (
      <span className={`ceo-delta ${up ? "is-up" : "is-down"}`}>
        {up ? "▲" : "▼"} {fmt(Math.abs(cur - prev))} vs {prevLabel}
      </span>
    );
  };

  // ---- Numbers for the chosen range ----
  const mrrNow = calc.now("mrr");
  const trend = Array.from({ length: 6 }, (_, i) => {
    const start = addMonths(`${todayKey.slice(0, 7)}-01`, i - 5);
    const end = i === 5 ? todayKey : monthEnd(start);
    return {
      label: keyToDate(start).toLocaleDateString("en-US", { month: "short" }),
      mrr: i === 5 ? mrrNow : calc.mrrAt(end),
      collected: calc.period("collected", start, end),
    };
  });
  const collected = calc.period("collected", r.start, r.end),
    collectedPrev = calc.period("collected", r.prevStart, r.prevEnd),
    failed = data.payments.filter((p) => p.status === "failed" && inRange(p.created_at)),
    pastDue = data.billing.filter((b) => b.status === "past_due"),
    cardNeeded = data.billing.filter((b) => b.status === "card_needed"),
    active = calc.now("active_members"),
    signed = calc.period("signed_plans", r.start, r.end),
    signedPrev = calc.period("signed_plans", r.prevStart, r.prevEnd),
    cancelled = new Set(
      data.history.filter((h) => h.new_status === "cancelled" && inRange(h.changed_at)).map((h) => h.member_id),
    ).size,
    churn = active + cancelled ? cancelled / (active + cancelled) : 0,
    trackingSince = data.history.length
      ? data.history.map((h) => dayKey(h.changed_at)).sort()[0]
      : "",
    sent = data.agreements.filter((a) => inRange(a.sent_at)),
    sentSigned = sent.filter((a) => a.status === "accepted").length,
    awaiting = data.agreements.filter((a) => ["sent", "viewed"].includes(a.status)).length,
    visitsDone = data.visits.filter((v) => v.status === "completed" && inRange(v.completed_at || v.scheduled_start)),
    visitsDonePrev = calc.period("visits_completed", r.prevStart, r.prevEnd),
    isMissed = (v: any) =>
      v.scheduled_start && dayKey(v.scheduled_start) < todayKey && !["completed", "cancelled"].includes(v.status),
    missed = data.visits.filter((v) => isMissed(v) && inRange(v.scheduled_start)),
    onTime = visitsDone.length + missed.length ? visitsDone.length / (visitsDone.length + missed.length) : 0,
    openTouchups = data.touchups.filter(
      (x) => !["completed", "declined", "cancelled", "paid_service_recommended"].includes(x.status),
    ),
    touchupsDone = data.touchups.filter((x) => x.status === "completed" && inRange(x.completed_at || x.updated_at)),
    upsell = data.touchups.filter((x) => x.status === "paid_service_recommended" && inRange(x.updated_at || x.created_at)),
    upsellValue = upsell.reduce((s, x) => s + Number(x.recommended_price || 0), 0),
    refs = data.referrals.filter((x) => inRange(x.created_at)),
    refsVerified = data.referrals.filter((x) => x.status === "verified" && inRange(x.verified_at || x.created_at));

  // ---- Estimates and invoices (one-time work) ----
  const estSent = data.estimates.filter((e) => inRange(e.sent_at)),
    estWon = estSent.filter((e) => e.status === "approved").length,
    estDecided = estSent.filter((e) => ["approved", "declined"].includes(e.status)).length,
    estOpen = data.estimates.filter(
      (e) => ["sent", "viewed"].includes(e.status) && (!e.valid_until || e.valid_until >= todayKey),
    ),
    estOpenValue = estOpen.reduce((s, e) => s + estimateValue(e), 0),
    estPlans = data.estimates.filter((e) => e.status === "approved" && e.chosen_kind === "plan" && inRange(e.approved_at)).length,
    owed = (i: any) => Math.max(0, Number(i.total || 0) - Number(i.amount_paid || 0)),
    invUnpaid = data.invoices.filter((i) => ["sent", "viewed"].includes(i.status) && owed(i) > 0),
    invOverdue = invUnpaid.filter((i) => i.due_date && i.due_date < todayKey),
    invPaid = data.invoices.filter((i) => i.status === "paid" && inRange(i.paid_at)),
    invPaidValue = invPaid.reduce((s, i) => s + Number(i.amount_paid || i.total || 0), 0),
    invDrafts = data.invoices.filter((i) => i.status === "draft").length;
  // ---- One-time jobs ----
  const jobsDone = data.jobs.filter((j) => j.status === "completed" && inRange(j.completed_at)),
    jobsDonePrev = calc.period("jobs_completed", r.prevStart, r.prevEnd),
    jobsTotals = jobsDone.map((j) => Number(j.total || 0)).filter((n) => n > 0),
    avgJob = jobsTotals.length ? jobsTotals.reduce((a, b) => a + b, 0) / jobsTotals.length : 0,
    jobsWaiting = data.jobs.filter((j) => j.status === "unscheduled").length,
    jobsMissed = data.jobs.filter((j) => isMissed(j) && inRange(j.scheduled_start)).length;

  // ---- Technician scorecard ----
  const techNames = [
    ...new Map(
      [
        ...data.technicians.filter((t) => t.active !== false).map((t) => t.full_name),
        ...[...data.visits, ...data.jobs].filter((v) => inRange(v.scheduled_start) && v.technician_name).map((v) => v.technician_name),
      ]
        .filter(Boolean)
        .map((n: string) => [n.trim().toLowerCase(), n.trim()]),
    ).values(),
  ];
  const techRows = techNames
    .map((name) => {
      const mine = [...data.visits, ...data.jobs].filter((v) => sameName(v.technician_name, name));
      const done = mine.filter((v) => v.status === "completed" && inRange(v.completed_at || v.scheduled_start)).length;
      const miss = mine.filter((v) => isMissed(v) && inRange(v.scheduled_start)).length;
      const touch = data.touchups.filter(
        (x) => sameName(x.assigned_staff_name, name) && x.status === "completed" && inRange(x.completed_at || x.updated_at),
      ).length;
      const cant = data.requests.filter((q) => sameName(q.technician_name, name) && inRange(q.created_at)).length;
      const flags = data.problems.filter(
        (p) => inRange(p.created_at) && String(p.title || "").toLowerCase().startsWith(`${name.toLowerCase()} flagged`),
      ).length;
      const rate = done + miss ? done / (done + miss) : null;
      return { name, done, miss, touch, cant, flags, rate };
    })
    .sort((a, b) => b.done + b.touch - (a.done + a.touch));

  // ---- Goals ----
  const goalRows = data.goals.map((g) => {
    const meta = GOAL_METRICS[g.metric] || { label: g.metric, kind: "period" as const };
    const value = meta.kind === "now" ? calc.now(g.metric) : calc.period(g.metric, g.starts_on, g.ends_on);
    const target = Number(g.target || 0);
    const base = meta.kind === "now" ? Number(g.start_value ?? 0) : 0;
    const startMs = keyToDate(g.starts_on).getTime(),
      endMs = keyToDate(g.ends_on).getTime() + DAY,
      nowMs = keyToDate(todayKey).getTime() + DAY / 2;
    const elapsed = Math.min(1, Math.max(0, (nowMs - startMs) / Math.max(DAY, endMs - startMs)));
    const progress = target > base ? Math.min(1, Math.max(0, (value - base) / (target - base))) : value >= target ? 1 : 0;
    const ended = todayKey > g.ends_on;
    const status: [string, "ok" | "warn" | "bad" | "info"] =
      value >= target
        ? ["Reached", "ok"]
        : ended
          ? ["Missed", "bad"]
          : progress + 0.001 >= elapsed
            ? ["On pace", "info"]
            : ["Behind", "warn"];
    const fmt = (n: number) => (meta.money ? money(n) : Math.round(n).toLocaleString());
    const daysLeft = Math.max(0, Math.ceil((endMs - nowMs) / DAY));
    return { g, meta, value, target, progress, elapsed, status, fmt, daysLeft, ended };
  });

  const removeGoal = async (id: string) => {
    const { error } = await db.from("business_goals").update({ archived_at: new Date().toISOString() }).eq("id", id);
    if (error) return showToast(`Goal could not be removed: ${error.message}`);
    showToast("Goal removed.");
    void load();
  };
  const saveGoal = async (form: any) => {
    const meta = GOAL_METRICS[form.metric];
    const row = {
      organization_id: organizationId,
      metric: form.metric,
      target: Number(form.target),
      starts_on: form.starts_on,
      ends_on: form.ends_on,
      note: form.note?.trim() || null,
      start_value: meta.kind === "now" ? (form.id ? form.start_value : calc.now(form.metric)) : null,
      updated_at: new Date().toISOString(),
    };
    const { error } = form.id
      ? await db.from("business_goals").update(row).eq("id", form.id)
      : await db.from("business_goals").insert({ ...row, created_by: userId || null });
    if (error) return showToast(`Goal could not be saved: ${error.message}`);
    setGoalForm(null);
    showToast(form.id ? "Goal updated." : "Goal added.");
    void load();
  };
  const newGoal = () =>
    setGoalForm({
      metric: features.plans ? "active_members" : "jobs_completed",
      target: "",
      starts_on: todayKey,
      ends_on: monthEnd(addMonths(`${todayKey.slice(0, 7)}-01`, 2)),
      note: "",
    });

  const show = (id: CardId) => cards.includes(id) && DEFAULT_CARDS.includes(id);
  const bars = (key: "mrr" | "collected") => {
    const max = Math.max(1, ...trend.map((t) => t[key]));
    return (
      <div className="ceo-bars" role="img" aria-label={trend.map((t) => `${t.label} ${money(t[key])}`).join(", ")}>
        {trend.map((t, i) => (
          <div className={`ceo-bar ${i === trend.length - 1 ? "is-now" : ""}`} key={t.label} title={`${t.label}: ${money(t[key])}`}>
            <i style={{ height: `${Math.max(4, (t[key] / max) * 100)}%` }} />
            <small>{t.label}</small>
          </div>
        ))}
      </div>
    );
  };

  return (
    <section className="admin-page ds-dashboard ceo-dashboard">
      <PageHead
        title={title}
        subtitle={`${shortDate(r.start)} to ${shortDate(r.end < todayKey ? r.end : todayKey)}`}
        actions={
          <>
            <div className="ds-seg" role="group" aria-label="Time range">
              {RANGES.map(([id, label]) => (
                <button key={id} type="button" aria-pressed={range === id} onClick={() => setRange(id)}>
                  {label}
                </button>
              ))}
            </div>
            <button className="ds-btn" type="button" onClick={() => setCustomizing(true)}>
              <Icon name="settings" size={16} /> Customize
            </button>
          </>
        }
      />

      {needsSql && (
        <div className="ds-callout ceo-callout" role="status">
          <Icon name="alert" size={18} />
          <span>
            Goals and cancellation tracking turn on after the database update for this page is run
            (file 20261215100000_ceo_dashboard.sql). Everything else below already works.
          </span>
        </div>
      )}

      {!cards.some((id) => DEFAULT_CARDS.includes(id)) && (
        <Card>
          <Empty>
            All cards are turned off.{" "}
            <button className="ds-btn ds-btn-sm" type="button" onClick={() => setCustomizing(true)}>
              Choose what to track
            </button>
          </Empty>
        </Card>
      )}

      {show("goals") && (
        <Card
          title="Goals"
          meta={goalRows.length ? `${goalRows.filter((x) => x.status[0] === "Reached").length} of ${goalRows.length} reached` : undefined}
          actions={
            <button className="ds-btn ds-btn-sm ds-btn-primary" type="button" disabled={needsSql} onClick={newGoal}>
              <Icon name="plus" size={14} /> Add goal
            </button>
          }
        >
          {!goalRows.length ? (
            <Empty>
              {features.plans
                ? "Set a target, like 60 active members by March 31 or $8,000 in monthly recurring revenue this quarter, and track whether you're on pace."
                : "Set a target, like 40 jobs done this month or $20,000 in one-time money collected this quarter, and track whether you're on pace."}
            </Empty>
          ) : (
            <div className="ceo-goals">
              {goalRows.map(({ g, meta, value, target, progress, elapsed, status, fmt, daysLeft, ended }) => (
                <div className="ceo-goal" key={g.id}>
                  <div className="ceo-goal-top">
                    <div>
                      <b>
                        {fmt(target)} {meta.label.toLowerCase().replace(" ($)", "")}
                      </b>
                      <small>
                        {meta.kind === "period" ? `${shortDate(g.starts_on)} to ` : "By "}
                        {shortDate(g.ends_on)}
                        {!ended && ` · ${daysLeft} ${daysLeft === 1 ? "day" : "days"} left`}
                        {g.note && ` · ${g.note}`}
                      </small>
                    </div>
                    <StatusPill label={status[0]} tone={status[1]} />
                  </div>
                  <div className="ceo-goal-bar" aria-label={`${pct(progress)} of the way`}>
                    <i style={{ width: `${progress * 100}%` }} className={`is-${status[1]}`} />
                    {!ended && progress < 1 && <span className="ceo-pace" style={{ left: `${elapsed * 100}%` }} title="Where you should be today" />}
                  </div>
                  <div className="ceo-goal-foot">
                    <span>
                      <b>{fmt(value)}</b> so far · {pct(progress)} of the way
                    </span>
                    <span className="ceo-goal-actions">
                      <button className="ds-btn ds-btn-sm ds-btn-ghost" type="button" onClick={() => setGoalForm({ ...g, target: String(g.target) })}>
                        Edit
                      </button>
                      <button className="ds-btn ds-btn-sm ds-btn-ghost" type="button" onClick={() => void removeGoal(g.id)}>
                        Remove
                      </button>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <div className="ceo-grid">
        {show("mrr") && (
          <Card title="Monthly recurring revenue" className="ceo-card ceo-wide" meta="From signed plans">
            <div className="ceo-big">
              <b>{money(mrrNow)}</b>
              <small>{money(mrrNow * 12)} a year at this rate</small>
            </div>
            {bars("mrr")}
          </Card>
        )}
        {show("collected") && (
          <Card title="Money collected" className="ceo-card ceo-wide" meta={`${features.plans ? (features.oneTime ? "Plan payments and paid invoices" : "Plan payments") : "Paid invoices"}, ${rangeLabel}`}>
            <div className="ceo-big">
              <b>{money(collected, true)}</b>
              {delta(collected, collectedPrev, (n) => money(n))}
            </div>
            {bars("collected")}
            {failed.length > 0 && (
              <p className="ceo-note is-bad">
                {failed.length} failed {failed.length === 1 ? "payment" : "payments"} {rangeLabel}.
              </p>
            )}
            <p className="ceo-note">Includes invoices you mark paid by cash or check.</p>
          </Card>
        )}
        {show("past_due") && (
          <Card title="Past-due accounts" className="ceo-card">
            <div className="ceo-big">
              <b className={pastDue.length ? "ds-tone-bad" : undefined}>{pastDue.length}</b>
              <small>{pastDue.length ? "Card payments to chase" : "Nobody is past due"}</small>
            </div>
            <dl className="ceo-kv">
              <div><dt>Waiting on a card</dt><dd>{cardNeeded.length}</dd></div>
              <div><dt>Failed {rangeLabel}</dt><dd>{failed.length}</dd></div>
            </dl>
            {navigate && (
              <button className="ds-btn ds-btn-sm" type="button" onClick={() => navigate("Agreements")}>
                See agreements
              </button>
            )}
          </Card>
        )}
        {show("members") && (
          <Card title="Members" className="ceo-card">
            <div className="ceo-big">
              <b>{active}</b>
              <small>Active members now</small>
            </div>
            <dl className="ceo-kv">
              <div><dt>New signed plans {rangeLabel}</dt><dd>{signed}</dd></div>
              <div><dt>Total members</dt><dd>{data.members.length}</dd></div>
            </dl>
            {delta(signed, signedPrev, (n) => `${n} signed`)}
          </Card>
        )}
        {show("churn") && (
          <Card title="Churn" className="ceo-card">
            <div className="ceo-big">
              <b className={churn > 0.05 ? "ds-tone-bad" : undefined}>{pct(churn)}</b>
              <small>
                {cancelled} {cancelled === 1 ? "member" : "members"} cancelled {rangeLabel}
              </small>
            </div>
            <p className="ceo-note">
              {needsSql
                ? "Starts counting once the database update is run."
                : trackingSince
                  ? `Counting cancellations since ${shortDate(trackingSince)}.`
                  : "Counting starts with the next cancellation."}
            </p>
          </Card>
        )}
        {show("pipeline") && (
          <Card title="Sales pipeline" className="ceo-card">
            <div className="ceo-big">
              <b>{sent.length ? pct(sentSigned / sent.length) : "–"}</b>
              <small>Close rate on plans sent {rangeLabel}</small>
            </div>
            <dl className="ceo-kv">
              <div><dt>Plans sent</dt><dd>{sent.length}</dd></div>
              <div><dt>Of those, signed</dt><dd>{sentSigned}</dd></div>
              <div><dt>Waiting to be signed now</dt><dd>{awaiting}</dd></div>
            </dl>
          </Card>
        )}
        {show("jobs") && (
          <Card title="One-time jobs" className="ceo-card">
            <div className="ceo-big">
              <b>{jobsDone.length}</b>
              <small>Jobs done {rangeLabel}</small>
              {delta(jobsDone.length, jobsDonePrev, (n) => `${n}`)}
            </div>
            <dl className="ceo-kv">
              <div><dt>One-time money collected</dt><dd>{money(invPaidValue)}</dd></div>
              <div><dt>Average job</dt><dd>{avgJob ? money(avgJob) : "–"}</dd></div>
              <div><dt>Missed (not done on their day)</dt><dd className={jobsMissed ? "ds-tone-bad" : undefined}>{jobsMissed}</dd></div>
              <div><dt>Waiting for a date now</dt><dd>{jobsWaiting}</dd></div>
            </dl>
            {navigate && jobsWaiting > 0 && (
              <button className="ds-btn ds-btn-sm" type="button" onClick={() => navigate("Jobs")}>
                Open jobs
              </button>
            )}
          </Card>
        )}
        {show("estimates") && (
          <Card title="Estimates" className="ceo-card">
            <div className="ceo-big">
              <b>{estDecided ? pct(estWon / estDecided) : "–"}</b>
              <small>Close rate on estimates sent {rangeLabel} that got an answer</small>
            </div>
            <dl className="ceo-kv">
              <div><dt>Estimates sent</dt><dd>{estSent.length}</dd></div>
              <div><dt>Approved</dt><dd>{estWon}</dd></div>
              <div><dt>Chose a service plan</dt><dd>{estPlans}</dd></div>
              <div><dt>Waiting on an answer now</dt><dd>{estOpen.length} ({money(estOpenValue)})</dd></div>
            </dl>
            {navigate && estOpen.length > 0 && (
              <button className="ds-btn ds-btn-sm" type="button" onClick={() => navigate("Estimates")}>
                Open estimates
              </button>
            )}
          </Card>
        )}
        {show("invoices") && (
          <Card title="Invoices" className="ceo-card">
            <div className="ceo-big">
              <b className={invOverdue.length ? "ds-tone-bad" : undefined}>
                {money(invUnpaid.reduce((s, i) => s + owed(i), 0))}
              </b>
              <small>
                Unpaid on {invUnpaid.length} {invUnpaid.length === 1 ? "invoice" : "invoices"}
              </small>
            </div>
            <dl className="ceo-kv">
              <div>
                <dt>Overdue</dt>
                <dd className={invOverdue.length ? "ds-tone-bad" : undefined}>
                  {invOverdue.length} ({money(invOverdue.reduce((s, i) => s + owed(i), 0))})
                </dd>
              </div>
              <div><dt>One-time money collected {rangeLabel}</dt><dd>{money(invPaidValue)}</dd></div>
              <div><dt>Drafts not sent yet</dt><dd>{invDrafts}</dd></div>
            </dl>
            {navigate && (invUnpaid.length > 0 || invDrafts > 0) && (
              <button className="ds-btn ds-btn-sm" type="button" onClick={() => navigate("Invoices")}>
                Open invoices
              </button>
            )}
          </Card>
        )}
        {show("visits") && (
          <Card title="Visits" className="ceo-card">
            <div className="ceo-big">
              <b>{visitsDone.length}</b>
              <small>Visits done {rangeLabel}</small>
              {delta(visitsDone.length, visitsDonePrev, (n) => `${n}`)}
            </div>
            <dl className="ceo-kv">
              <div><dt>Missed (not done on their day)</dt><dd className={missed.length ? "ds-tone-bad" : undefined}>{missed.length}</dd></div>
              <div><dt>On-time rate</dt><dd>{visitsDone.length + missed.length ? pct(onTime) : "–"}</dd></div>
            </dl>
            {missed.length > 0 && navigate && (
              <button className="ds-btn ds-btn-sm" type="button" onClick={() => navigate("Schedule")}>
                Reschedule missed visits
              </button>
            )}
          </Card>
        )}
        {show("touchups") && (
          <Card title="Touch-ups" className="ceo-card">
            <div className="ceo-big">
              <b>{openTouchups.length}</b>
              <small>Open requests now</small>
            </div>
            <dl className="ceo-kv">
              <div><dt>Finished {rangeLabel}</dt><dd>{touchupsDone.length}</dd></div>
            </dl>
            {navigate && openTouchups.length > 0 && (
              <button className="ds-btn ds-btn-sm" type="button" onClick={() => navigate("Operations")}>
                Open touch-ups
              </button>
            )}
          </Card>
        )}
        {show("upsell") && (
          <Card title="Paid work recommended" className="ceo-card">
            <div className="ceo-big">
              <b>{money(upsellValue)}</b>
              <small>
                {upsell.length} {upsell.length === 1 ? "recommendation" : "recommendations"} {rangeLabel}
              </small>
            </div>
            <p className="ceo-note">Touch-ups your team marked as paid work, with the price they quoted.</p>
          </Card>
        )}
        {show("referrals") && (
          <Card title="Referrals" className="ceo-card">
            <div className="ceo-big">
              <b>{refs.length}</b>
              <small>Came in {rangeLabel}</small>
            </div>
            <dl className="ceo-kv">
              <div><dt>Verified {rangeLabel}</dt><dd>{refsVerified.length}</dd></div>
            </dl>
          </Card>
        )}
      </div>

      {show("techs") && (
        <Card title="Technician scorecard" meta={RANGES.find(([id]) => id === range)![1]} flush>
          {!techRows.length ? (
            <Empty>Add technicians in Settings &gt; Team, or assign technicians to visits, to see their numbers.</Empty>
          ) : (
            <div className="ds-table-wrap">
              <table className="ds-table ceo-tech-table">
                <thead>
                  <tr>
                    <th>Technician</th>
                    <th className="ds-num">{features.plans ? (features.oneTime ? "Visits & jobs done" : "Visits done") : "Jobs done"}</th>
                    {features.plans && <th className="ds-num">Touch-ups done</th>}
                    <th className="ds-num">Missed</th>
                    <th className="ds-num">On-time</th>
                    <th className="ds-num">Can&apos;t make it</th>
                    <th className="ds-num">Problems flagged</th>
                  </tr>
                </thead>
                <tbody>
                  {techRows.map((t) => (
                    <tr key={t.name}>
                      <td><b>{t.name}</b></td>
                      <td className="ds-num">{t.done}</td>
                      {features.plans && <td className="ds-num">{t.touch}</td>}
                      <td className={`ds-num ${t.miss ? "ds-tone-bad" : ""}`}>{t.miss}</td>
                      <td className="ds-num">{t.rate === null ? "–" : pct(t.rate)}</td>
                      <td className="ds-num">{t.cant}</td>
                      <td className="ds-num">{t.flags}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {customizing && (
        <CustomizeDialog
          cards={cards}
          available={DEFAULT_CARDS}
          onClose={() => setCustomizing(false)}
          onSave={(next) => {
            // Keep the choice for cards of work this company has turned off,
            // so turning it back on brings them back as they were.
            const offKind = cards.filter((id) => !DEFAULT_CARDS.includes(id));
            void saveCards(ALL_CARDS.filter((id) => next.includes(id) || offKind.includes(id)));
            setCustomizing(false);
          }}
        />
      )}
      {goalForm && (
        <GoalDialog
          form={goalForm}
          current={(metric) => calc.now(metric)}
          features={features}
          onClose={() => setGoalForm(null)}
          onSave={saveGoal}
          programName={programName}
        />
      )}
    </section>
  );
}

function CustomizeDialog({
  cards,
  available,
  onClose,
  onSave,
}: {
  cards: CardId[];
  available: CardId[];
  onClose: () => void;
  onSave: (next: CardId[]) => void;
}) {
  const [picked, setPicked] = useState<CardId[]>(cards);
  const toggle = (id: CardId) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={onClose} />
      <section className="ds-modal ds-modal-wide" role="dialog" aria-modal="true" aria-labelledby="ceo-customize-title">
        <div className="ds-modal-head">
          <h2 id="ceo-customize-title">Choose what to track</h2>
          <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={onClose} aria-label="Close">
            <Icon name="close" size={18} />
          </button>
        </div>
        <p>Turn a card on to add it to your dashboard. Only you see your choices.</p>
        <div className="ceo-pick-list">
          {CEO_CARDS.filter((c) => available.includes(c.id)).map((c) => (
            <label className="ceo-pick" key={c.id} aria-label={c.title}>
              <input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
              <span>
                <b>{c.title}</b>
                <small>{c.help}</small>
              </span>
            </label>
          ))}
        </div>
        <div className="ds-form-actions">
          <button className="ds-btn ds-btn-ghost" type="button" onClick={() => setPicked(available)}>
            Turn all on
          </button>
          <button className="ds-btn ds-btn-primary" type="button" onClick={() => onSave(available.filter((id) => picked.includes(id)))}>
            Save
          </button>
        </div>
      </section>
    </div>
  );
}

function GoalDialog({
  form: initial,
  current,
  onClose,
  onSave,
  programName,
  features = DEFAULT_FEATURES,
}: {
  form: any;
  features?: BusinessFeatures;
  current: (metric: string) => number;
  onClose: () => void;
  onSave: (form: any) => Promise<void> | void;
  programName: string;
}) {
  const [form, setForm] = useState<any>(initial),
    [busy, setBusy] = useState(false);
  const meta = GOAL_METRICS[form.metric];
  const valid = Number(form.target) > 0 && form.ends_on && form.starts_on && form.ends_on >= form.starts_on;
  const set = (k: string, v: string) => setForm((f: any) => ({ ...f, [k]: v }));
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={() => !busy && onClose()} />
      <section className="ds-modal ds-modal-wide" role="dialog" aria-modal="true" aria-labelledby="ceo-goal-title">
        <div className="ds-modal-head">
          <h2 id="ceo-goal-title">{form.id ? "Edit goal" : "Add a goal"}</h2>
          <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={onClose} aria-label="Close" disabled={busy}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!valid) return;
            setBusy(true);
            await onSave(form);
            setBusy(false);
          }}
        >
          <div className="ds-form-grid">
            <label className="ds-field wide">
              What to track
              <select value={form.metric} disabled={!!form.id} onChange={(e) => set("metric", e.target.value)}>
                {Object.entries(GOAL_METRICS)
                  .filter(([id, m]) => !m.for || kindOn(m.for, features) || id === form.metric)
                  .map(([id, m]) => (
                  <option key={id} value={id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <small>
                {meta.kind === "now"
                  ? `Right now: ${meta.money ? money(current(form.metric)) : current(form.metric)}. Progress counts from here.`
                  : `Counts what happens between the start and end dates.`}
              </small>
            </label>
            <label className="ds-field">
              Target{meta.money ? " ($)" : ""}
              <input
                type="number"
                min="1"
                step={meta.money ? "0.01" : "1"}
                inputMode="decimal"
                required
                value={form.target}
                onChange={(e) => set("target", e.target.value)}
              />
            </label>
            <label className="ds-field">
              {meta.kind === "now" ? "Reach it by" : "End date"}
              <input type="date" required value={form.ends_on} min={form.starts_on} onChange={(e) => set("ends_on", e.target.value)} />
            </label>
            {meta.kind === "period" && (
              <label className="ds-field">
                Start date
                <input type="date" required value={form.starts_on} max={form.ends_on} onChange={(e) => set("starts_on", e.target.value)} />
              </label>
            )}
            <label className="ds-field wide">
              Note <small>Optional</small>
              <input
                value={form.note || ""}
                maxLength={120}
                placeholder={`e.g. Grow the ${programName} before spring`}
                onChange={(e) => set("note", e.target.value)}
              />
            </label>
          </div>
          <div className="ds-form-actions">
            <button className="ds-btn ds-btn-ghost" type="button" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button className="ds-btn ds-btn-primary" type="submit" disabled={!valid || busy}>
              {busy ? "Saving…" : "Save goal"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
