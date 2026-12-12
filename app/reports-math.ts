/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Reports (app/reports.tsx): date ranges, chart buckets, CSV and every
// report's numbers. Pure, so tests/reports.test.mjs can run it with node.
// Everything is worked out in the browser from tables the app already reads,
// always for one company (every query is filtered by organization_id).

export type Fmt = "money" | "count" | "pct" | "date" | "text" | "days";
export type Kind = "shared" | "plans" | "oneTime";
export type CategoryId = "money" | "plans" | "sales" | "leads" | "team" | "customers";
export type Range = { start: string; end: string; prevStart: string; prevEnd: string };
export type Stat = { label: string; value: number | null; fmt: Fmt; prev?: number | null; lowerIsBetter?: boolean };
export type Series = { name: string; values: number[]; tone?: "main" | "second" | "prev" };
export type Chart =
  | { type: "time"; labels: string[]; series: Series[]; fmt: Fmt }
  | { type: "bars"; labels: string[]; values: number[]; fmt: Fmt };
export type Column = { key: string; label: string; fmt?: Fmt; /** The number shown on the right in the phone list. */ primary?: boolean };
export type Open = { section: string; memberId?: string | null; recordId?: string | null; tab?: string };
export type Row = Record<string, any> & { _open?: Open };
export type ReportResult = { stats: Stat[]; chart: Chart | null; columns: Column[]; rows: Row[]; empty: string; note?: string };
export type Ctx = { todayKey: string; dayKey: (v?: string | Date | null) => string; estimateValue: (e: any) => number; programName?: string };
export type Data = {
  members: any[]; agreements: any[]; visits: any[]; payments: any[]; invoices: any[]; estimates: any[]; jobs: any[];
  leads: any[]; history: any[]; plans: any[]; properties: any[]; profiles: any[]; campaigns: any[]; prefs: any[];
  reviews: any[]; requests: any[]; technicians: any[];
};
export type Report = {
  id: string;
  cat: CategoryId;
  title: string;
  help: string;
  kind: Kind;
  /** "range": uses the date range. "now": a snapshot of today (no range). */
  mode: "range" | "now";
  /** Opens another screen instead of a report. */
  link?: string;
  run?: (d: Data, r: Range, ctx: Ctx) => ReportResult;
};

export const EMPTY_DATA: Data = {
  members: [], agreements: [], visits: [], payments: [], invoices: [], estimates: [], jobs: [], leads: [], history: [],
  plans: [], properties: [], profiles: [], campaigns: [], prefs: [], reviews: [], requests: [], technicians: [],
};

export const CATEGORIES: { id: CategoryId; title: string; icon: string; help: string }[] = [
  { id: "money", title: "Money", icon: "money", help: "What came in, how people paid and what's still owed." },
  { id: "plans", title: "Plans", icon: "sparkle", help: "Recurring revenue, members joining and leaving." },
  { id: "sales", title: "Sales", icon: "clipboard", help: "Estimates, close rate, average job and what sells." },
  { id: "leads", title: "Leads", icon: "funnel", help: "Where leads come from and how many turn into customers." },
  { id: "team", title: "Team", icon: "members", help: "Visits and jobs done, missed, and each technician's numbers." },
  { id: "customers", title: "Customers", icon: "user", help: "New customers, your best customers, where they live and reviews." },
];

// ---------------------------------------------------------------- dates

const DAY = 86400000;
const toMs = (key: string) => Date.parse(`${key}T00:00:00Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (key: string, n: number) => fromMs(toMs(key) + n * DAY);
const monthStart = (key: string) => `${key.slice(0, 7)}-01`;
export const addMonths = (key: string, n: number) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
};
const monthEnd = (key: string) => addDays(addMonths(monthStart(key), 1), -1);
const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY);
/** Same day of another month, kept inside that month (Mar 31 -> Feb 28). */
const sameDayIn = (key: string, monthKey: string) => {
  const last = monthEnd(monthKey);
  const day = Math.min(Number(key.slice(8, 10)), Number(last.slice(8, 10)));
  return `${monthKey.slice(0, 7)}-${String(day).padStart(2, "0")}`;
};

export const RANGE_OPTIONS = [
  ["month", "This month"],
  ["last_month", "Last month"],
  ["ytd", "Year to date"],
  ["custom", "Custom"],
] as const;
export type RangeId = (typeof RANGE_OPTIONS)[number][0];

/**
 * The dates a report covers and the period it compares with. This month and
 * year to date compare with the same days of the month or year before, so a
 * half-finished month isn't set against a whole one.
 */
export function rangeFor(id: RangeId, todayKey: string, custom?: { start?: string; end?: string }): Range {
  if (id === "last_month") {
    const start = addMonths(monthStart(todayKey), -1);
    const prevStart = addMonths(start, -1);
    return { start, end: monthEnd(start), prevStart, prevEnd: monthEnd(prevStart) };
  }
  if (id === "ytd") {
    const y = Number(todayKey.slice(0, 4));
    const lastYearDay = todayKey.slice(5) === "02-29" ? `${y - 1}-02-28` : `${y - 1}${todayKey.slice(4)}`;
    return { start: `${y}-01-01`, end: todayKey, prevStart: `${y - 1}-01-01`, prevEnd: lastYearDay };
  }
  if (id === "custom" && custom?.start && custom?.end) {
    const [start, end] = custom.start <= custom.end ? [custom.start, custom.end] : [custom.end, custom.start];
    const span = daysBetween(start, end);
    const prevEnd = addDays(start, -1);
    return { start, end, prevStart: addDays(prevEnd, -span), prevEnd };
  }
  const start = monthStart(todayKey);
  const prevStart = addMonths(start, -1);
  return { start, end: todayKey, prevStart, prevEnd: sameDayIn(todayKey, prevStart) };
}

export type Bucket = { start: string; end: string; label: string };
/** Chart columns: days for up to a month, weeks for up to four months, then months. */
export function bucketsFor(start: string, end: string): Bucket[] {
  const span = daysBetween(start, end) + 1;
  const out: Bucket[] = [];
  const md = (k: string) => new Date(`${k}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  if (span <= 31) {
    for (let k = start; k <= end; k = addDays(k, 1)) out.push({ start: k, end: k, label: md(k) });
  } else if (span <= 124) {
    for (let k = start; k <= end; k = addDays(k, 7)) {
      const e = addDays(k, 6) < end ? addDays(k, 6) : end;
      out.push({ start: k, end: e, label: md(k) });
    }
  } else {
    for (let k = monthStart(start); k <= end; k = addMonths(k, 1)) {
      const s = k < start ? start : k;
      const e = monthEnd(k) < end ? monthEnd(k) : end;
      const y = k.slice(2, 4);
      out.push({ start: s, end: e, label: new Date(`${k}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }) + (start.slice(0, 4) !== end.slice(0, 4) ? ` '${y}` : "") });
    }
  }
  return out;
}

// ---------------------------------------------------------------- CSV

const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  // Cells that start with = + - @ are read as formulas by spreadsheets.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export function toCsv(columns: Column[], rows: Row[]): string {
  const raw = (row: Row, c: Column) => {
    const v = row[c.key];
    if (v == null) return "";
    if (c.fmt === "money") return Number(v).toFixed(2);
    if (c.fmt === "pct") return `${Math.round(Number(v) * 100)}%`;
    return v;
  };
  return [columns.map((c) => csvCell(c.label)).join(","), ...rows.map((r) => columns.map((c) => csvCell(raw(r, c))).join(","))].join("\r\n");
}

// ---------------------------------------------------------------- helpers

const num = (v: unknown) => Number(v || 0) || 0;
const sum = <T,>(list: T[], f: (x: T) => number) => list.reduce((s, x) => s + f(x), 0);
const rate = (a: number, b: number) => (b ? a / b : null);
const nameOf = (m: any) => (m ? `${m.first_name || ""} ${m.last_name || ""}`.trim() : "") || "Unknown";
const isPlanMember = (m: any) => m && m.customer_type !== "one_time";
const memberOpen = (m: any): Open | undefined =>
  m ? (isPlanMember(m) ? { section: "Members", memberId: m.id } : { section: "Customers", memberId: m.id }) : undefined;
const monthly = (a: any) =>
  num(a.recurring_amount) *
  (a.billing_frequency === "quarterly" ? 1 / 3 : a.billing_frequency === "semiannual" ? 1 / 6 : a.billing_frequency === "annual" ? 1 / 12 : 1);
const dollars = (s: string) => Number(s.replace(/,/g, "")) || 0;
/** The card fee inside a payment ("… · includes $3.90 card fee"). */
export const cardFeeOf = (p: any) => {
  const m = String(p.description || "").match(/includes \$([\d,]+(?:\.\d+)?) card fee/);
  return m ? dollars(m[1]) : 0;
};
/** How much of a payment was refunded ("… (refunded $50.00)", or all of it). */
export const refundOf = (p: any) => {
  const m = String(p.description || "").match(/\(refunded \$([\d,]+(?:\.\d+)?)\)/);
  if (m) return dollars(m[1]);
  return p.status === "refunded" ? num(p.amount) : 0;
};
export const methodOf = (p: any) => {
  const m = String(p.method || "card").toLowerCase();
  return m === "cash" ? "Cash" : m === "check" ? "Check" : m === "card" ? "Card" : "Other";
};
const payWhen = (p: any) => p.paid_at || p.created_at;
const what = (p: any) =>
  String(p.description || "").replace(/ · includes .*$/, "").replace(/ \(refunded .*\)$/, "") ||
  (p.kind === "setup" ? "First plan payment" : p.kind === "recurring" ? "Plan payment" : "Payment");
const titleCase = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s);
/** Money on one line item: quantity x price, but never under its minimum. */
const lineTotal = (it: any) => Math.max(num(it.quantity || 1) * num(it.unit_price), num(it.minimum));

function makeTools(d: Data, ctx: Ctx) {
  const byId = new Map(d.members.map((m) => [m.id, m]));
  const within = (v: any, start: string, end: string) => {
    const k = ctx.dayKey(v);
    return !!k && k >= start && k <= end;
  };
  const series = <T,>(list: T[], when: (x: T) => any, value: (x: T) => number, bks: Bucket[]) =>
    bks.map((b) => sum(list.filter((x) => within(when(x), b.start, b.end)), value));
  const paid = d.payments.filter((p) => p.status === "paid" || (p.status === "refunded" && refundOf(p) < num(p.amount)));
  const isMissed = (v: any) =>
    v.scheduled_start && ctx.dayKey(v.scheduled_start) < ctx.todayKey && !["completed", "cancelled", "skipped", "declined"].includes(v.status);
  const leadSource = (l: any) => l.lead_source || (l.origin === "form" ? "Quote form" : "Added by hand");
  return { byId, member: (id: string) => byId.get(id), within, series, paid, isMissed, leadSource };
}

// Plan revenue as of a past day: plans signed by then, leaving out members
// who had already cancelled or paused by then (when we know the date).
function mrrAt(d: Data, ctx: Ctx, endKey: string) {
  return sum(
    d.agreements
      .filter((a) => a.status === "accepted" && ctx.dayKey(a.accepted_at || a.created_at) <= endKey)
      .filter((a) => {
        const status = a.members?.status;
        if (!["cancelled", "paused"].includes(status)) return true;
        const stopped = d.history
          .filter((h) => h.member_id === a.member_id && ["cancelled", "paused"].includes(h.new_status))
          .map((h) => ctx.dayKey(h.changed_at))
          .sort()
          .at(-1);
        return stopped ? stopped > endKey : false;
      }),
    monthly,
  );
}

// ---------------------------------------------------------------- reports

export const REPORTS: Report[] = [
  // ---- Money
  {
    id: "collected", cat: "money", kind: "shared", mode: "range",
    title: "Money collected",
    help: "Every payment that came in: plan card payments, invoices and deposits, plus cash and check you marked paid.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const bks = bucketsFor(r.start, r.end);
      const list = t.paid.filter((p) => t.within(payWhen(p), r.start, r.end));
      const prev = t.paid.filter((p) => t.within(payWhen(p), r.prevStart, r.prevEnd));
      const total = sum(list, (p) => num(p.amount));
      return {
        stats: [
          { label: "Collected", value: total, fmt: "money", prev: sum(prev, (p) => num(p.amount)) },
          { label: "Payments", value: list.length, fmt: "count", prev: prev.length },
          { label: "Average payment", value: list.length ? total / list.length : null, fmt: "money", prev: prev.length ? sum(prev, (p) => num(p.amount)) / prev.length : null },
        ],
        chart: { type: "time", labels: bks.map((b) => b.label), series: [{ name: "Collected", values: t.series(list, payWhen, (p) => num(p.amount), bks) }], fmt: "money" },
        columns: [
          { key: "date", label: "Date", fmt: "date" },
          { key: "customer", label: "Customer" },
          { key: "what", label: "For" },
          { key: "method", label: "Paid by" },
          { key: "amount", label: "Amount", fmt: "money" },
        ],
        rows: list
          .sort((a, b) => String(payWhen(b)).localeCompare(String(payWhen(a))))
          .map((p) => {
            const m = t.member(p.member_id);
            return { date: ctx.dayKey(payWhen(p)), customer: nameOf(m), what: what(p), method: methodOf(p), amount: num(p.amount), _open: p.invoice_id ? { section: "Invoices", recordId: p.invoice_id } : memberOpen(m) };
          }),
        empty: "No payments in these dates.",
      };
    },
  },
  {
    id: "methods", cat: "money", kind: "shared", mode: "range",
    title: "Payments by method",
    help: "Card, cash and check side by side, so you know what to deposit.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const list = t.paid.filter((p) => t.within(payWhen(p), r.start, r.end));
      const prev = t.paid.filter((p) => t.within(payWhen(p), r.prevStart, r.prevEnd));
      const methods = ["Card", "Cash", "Check", "Other"];
      const rows = methods
        .map((name) => {
          const mine = list.filter((p) => methodOf(p) === name);
          return { method: name, payments: mine.length, amount: sum(mine, (p) => num(p.amount)) };
        })
        .filter((row) => row.payments || row.method !== "Other");
      const total = sum(list, (p) => num(p.amount));
      const by = (l: any[], m: string) => sum(l.filter((p) => methodOf(p) === m), (p) => num(p.amount));
      return {
        stats: [
          { label: "Card", value: by(list, "Card"), fmt: "money", prev: by(prev, "Card") },
          { label: "Cash", value: by(list, "Cash"), fmt: "money", prev: by(prev, "Cash") },
          { label: "Check", value: by(list, "Check"), fmt: "money", prev: by(prev, "Check") },
        ],
        chart: { type: "bars", labels: rows.map((x) => x.method), values: rows.map((x) => x.amount), fmt: "money" },
        columns: [
          { key: "method", label: "Method" },
          { key: "payments", label: "Payments", fmt: "count" },
          { key: "amount", label: "Amount", fmt: "money", primary: true },
          { key: "share", label: "Share", fmt: "pct" },
        ],
        rows: rows.map((x) => ({ ...x, share: total ? x.amount / total : 0 })),
        empty: "No payments in these dates.",
      };
    },
  },
  {
    id: "unpaid", cat: "money", kind: "oneTime", mode: "now",
    title: "Unpaid invoices",
    help: "What customers owe right now, grouped by how late it is.",
    run(d, _r, ctx) {
      const t = makeTools(d, ctx);
      const owed = (i: any) => Math.max(0, num(i.total) - num(i.amount_paid));
      const open = d.invoices.filter((i) => ["sent", "viewed"].includes(i.status) && owed(i) > 0);
      const late = (i: any) => (i.due_date && i.due_date < ctx.todayKey ? daysBetween(i.due_date, ctx.todayKey) : 0);
      const groups: [string, (n: number) => boolean][] = [
        ["Not due yet", (n) => n === 0],
        ["1–30 days late", (n) => n >= 1 && n <= 30],
        ["31–60 days late", (n) => n > 30 && n <= 60],
        ["61–90 days late", (n) => n > 60 && n <= 90],
        ["Over 90 days late", (n) => n > 90],
      ];
      const overdue = open.filter((i) => late(i) > 0);
      return {
        stats: [
          { label: "Owed to you", value: sum(open, owed), fmt: "money" },
          { label: "Overdue", value: sum(overdue, owed), fmt: "money", lowerIsBetter: true },
          { label: "Unpaid invoices", value: open.length, fmt: "count" },
        ],
        chart: { type: "bars", labels: groups.map(([g]) => g), values: groups.map(([, f]) => sum(open.filter((i) => f(late(i))), owed)), fmt: "money" },
        columns: [
          { key: "number", label: "Invoice" },
          { key: "customer", label: "Customer" },
          { key: "due", label: "Due", fmt: "date" },
          { key: "late", label: "Days late", fmt: "count" },
          { key: "owed", label: "Owed", fmt: "money" },
        ],
        rows: open
          .sort((a, b) => late(b) - late(a))
          .map((i) => ({ number: `#${i.number ?? ""}`, customer: nameOf(t.member(i.member_id)), due: i.due_date || "", late: late(i), owed: owed(i), _open: { section: "Invoices", recordId: i.id } })),
        empty: "Nobody owes you anything right now.",
      };
    },
  },
  {
    id: "upcoming", cat: "money", kind: "shared", mode: "now", link: "Upcoming Payments",
    title: "Upcoming payments",
    help: "Plan charges and invoices coming due in the next 7, 30 or 90 days.",
  },
  {
    id: "card_fees", cat: "money", kind: "oneTime", mode: "range",
    title: "Card fees",
    help: "The card fee customers paid on one-time invoices. Plan members never pay one.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const bks = bucketsFor(r.start, r.end);
      const withFee = t.paid.filter((p) => cardFeeOf(p) > 0);
      const list = withFee.filter((p) => t.within(payWhen(p), r.start, r.end));
      const prev = withFee.filter((p) => t.within(payWhen(p), r.prevStart, r.prevEnd));
      return {
        stats: [
          { label: "Card fees collected", value: sum(list, cardFeeOf), fmt: "money", prev: sum(prev, cardFeeOf) },
          { label: "Payments with a fee", value: list.length, fmt: "count", prev: prev.length },
        ],
        chart: { type: "time", labels: bks.map((b) => b.label), series: [{ name: "Card fees", values: t.series(list, payWhen, cardFeeOf, bks) }], fmt: "money" },
        columns: [
          { key: "date", label: "Date", fmt: "date" },
          { key: "customer", label: "Customer" },
          { key: "what", label: "For" },
          { key: "amount", label: "Paid", fmt: "money" },
          { key: "fee", label: "Card fee", fmt: "money", primary: true },
        ],
        rows: list.map((p) => ({ date: ctx.dayKey(payWhen(p)), customer: nameOf(t.member(p.member_id)), what: what(p), amount: num(p.amount), fee: cardFeeOf(p), _open: p.invoice_id ? { section: "Invoices", recordId: p.invoice_id } : undefined })),
        empty: "No card fees in these dates. Turn the fee on in Settings > Price book.",
      };
    },
  },
  {
    id: "refunds", cat: "money", kind: "shared", mode: "range",
    title: "Refunds",
    help: "Money you gave back through Stripe.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const bks = bucketsFor(r.start, r.end);
      const when = (p: any) => p.updated_at || p.paid_at || p.created_at;
      const all = d.payments.filter((p) => refundOf(p) > 0);
      const list = all.filter((p) => t.within(when(p), r.start, r.end));
      const prev = all.filter((p) => t.within(when(p), r.prevStart, r.prevEnd));
      return {
        stats: [
          { label: "Refunded", value: sum(list, refundOf), fmt: "money", prev: sum(prev, refundOf), lowerIsBetter: true },
          { label: "Refunds", value: list.length, fmt: "count", prev: prev.length, lowerIsBetter: true },
        ],
        chart: { type: "time", labels: bks.map((b) => b.label), series: [{ name: "Refunded", values: t.series(list, when, refundOf, bks) }], fmt: "money" },
        columns: [
          { key: "date", label: "Date", fmt: "date" },
          { key: "customer", label: "Customer" },
          { key: "what", label: "For" },
          { key: "refund", label: "Refunded", fmt: "money" },
        ],
        rows: list.map((p) => {
          const m = t.member(p.member_id);
          return { date: ctx.dayKey(when(p)), customer: nameOf(m), what: what(p), refund: refundOf(p), _open: p.invoice_id ? { section: "Invoices", recordId: p.invoice_id } : memberOpen(m) };
        }),
        empty: "No refunds in these dates.",
      };
    },
  },

  // ---- Plans
  {
    id: "mrr", cat: "plans", kind: "plans", mode: "range",
    title: "Monthly recurring revenue",
    help: "What signed plans bring in each month, month by month.",
    run(d, r, ctx) {
      const months: string[] = [];
      for (let k = monthStart(r.start); k <= r.end; k = addMonths(k, 1)) months.push(k);
      // Always show at least six months so the trend means something.
      while (months.length < 6) months.unshift(addMonths(months[0], -1));
      const endOf = (k: string) => (monthEnd(k) < ctx.todayKey ? monthEnd(k) : ctx.todayKey);
      const values = months.map((k) => mrrAt(d, ctx, endOf(k)));
      const end = mrrAt(d, ctx, r.end < ctx.todayKey ? r.end : ctx.todayKey);
      const before = mrrAt(d, ctx, r.prevEnd);
      const label = (k: string) => new Date(`${k}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
      return {
        stats: [
          { label: "Monthly recurring revenue", value: end, fmt: "money", prev: before },
          { label: "A year at this rate", value: end * 12, fmt: "money", prev: before * 12 },
        ],
        chart: { type: "time", labels: months.map(label), series: [{ name: "Monthly recurring revenue", values }], fmt: "money" },
        columns: [
          { key: "month", label: "Month" },
          { key: "mrr", label: "Monthly recurring revenue", fmt: "money", primary: true },
          { key: "change", label: "Change", fmt: "money" },
        ],
        rows: months.map((k, i) => ({ month: label(k), mrr: values[i], change: i ? values[i] - values[i - 1] : null })).reverse(),
        empty: "No signed plans yet.",
        note: "Leaves out members who are paused or cancelled.",
      };
    },
  },
  {
    id: "growth", cat: "plans", kind: "plans", mode: "range",
    title: "New members vs cancels",
    help: "Plans signed and members who cancelled, and your churn rate.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const bks = bucketsFor(r.start, r.end);
      const signed = d.agreements.filter((a) => a.status === "accepted" && a.accepted_at);
      const cancels = d.history.filter((h) => h.new_status === "cancelled");
      const inR = (l: any[], f: (x: any) => any, s: string, e: string) => l.filter((x) => t.within(f(x), s, e));
      const n = inR(signed, (a) => a.accepted_at, r.start, r.end), np = inR(signed, (a) => a.accepted_at, r.prevStart, r.prevEnd);
      const c = inR(cancels, (h) => h.changed_at, r.start, r.end), cp = inR(cancels, (h) => h.changed_at, r.prevStart, r.prevEnd);
      const active = d.members.filter((m) => isPlanMember(m) && m.status === "active").length;
      const churn = (cancelled: number) => rate(cancelled, active + cancelled);
      const rows = [
        ...n.map((a) => ({ date: ctx.dayKey(a.accepted_at), customer: nameOf(t.member(a.member_id)), change: "Signed a plan", plan: a.title || "", _open: memberOpen(t.member(a.member_id)) })),
        ...c.map((h) => ({ date: ctx.dayKey(h.changed_at), customer: nameOf(t.member(h.member_id)), change: "Cancelled", plan: "", _open: memberOpen(t.member(h.member_id)) })),
      ].sort((a, b) => b.date.localeCompare(a.date));
      return {
        stats: [
          { label: "New plans", value: n.length, fmt: "count", prev: np.length },
          { label: "Cancelled", value: c.length, fmt: "count", prev: cp.length, lowerIsBetter: true },
          { label: "Net change", value: n.length - c.length, fmt: "count", prev: np.length - cp.length },
          { label: "Churn", value: churn(c.length), fmt: "pct", prev: churn(cp.length), lowerIsBetter: true },
        ],
        chart: {
          type: "time", labels: bks.map((b) => b.label), fmt: "count",
          series: [
            { name: "New plans", values: t.series(n, (a) => a.accepted_at, () => 1, bks), tone: "main" },
            { name: "Cancelled", values: t.series(c, (h) => h.changed_at, () => 1, bks), tone: "second" },
          ],
        },
        columns: [
          { key: "date", label: "Date", fmt: "date" },
          { key: "customer", label: "Member" },
          { key: "change", label: "What happened" },
          { key: "plan", label: "Plan" },
        ],
        rows,
        empty: "No plans signed or cancelled in these dates.",
        note: d.history.length ? undefined : "Cancellations count from the day cancel tracking was turned on.",
      };
    },
  },
  {
    id: "by_plan", cat: "plans", kind: "plans", mode: "now",
    title: "Active members by plan",
    help: "How many members are on each plan and what each plan brings in.",
    run(d) {
      const live = d.agreements.filter((a) => a.status === "accepted" && !["cancelled", "paused"].includes(a.members?.status));
      const names = new Map(d.plans.map((p) => [p.id, p.name]));
      const groups = new Map<string, any[]>();
      for (const a of live) {
        const key = names.get(a.service_plan_id) || a.title || "Service plan";
        groups.set(key, [...(groups.get(key) || []), a]);
      }
      const rows = [...groups.entries()]
        .map(([plan, list]) => ({ plan, members: new Set(list.map((a) => a.member_id)).size, mrr: sum(list, monthly) }))
        .sort((a, b) => b.members - a.members);
      const total = sum(rows, (x) => x.mrr);
      return {
        stats: [
          { label: "Members on a plan", value: new Set(live.map((a) => a.member_id)).size, fmt: "count" },
          { label: "Plans you sell", value: rows.length, fmt: "count" },
          { label: "Monthly recurring revenue", value: total, fmt: "money" },
        ],
        chart: { type: "bars", labels: rows.map((x) => x.plan), values: rows.map((x) => x.members), fmt: "count" },
        columns: [
          { key: "plan", label: "Plan" },
          { key: "members", label: "Members", fmt: "count", primary: true },
          { key: "mrr", label: "Per month", fmt: "money" },
          { key: "share", label: "Share of revenue", fmt: "pct" },
        ],
        rows: rows.map((x) => ({ ...x, share: total ? x.mrr / total : 0, _open: { section: "Plans" } })),
        empty: "No active plans yet.",
      };
    },
  },
  {
    id: "pauses", cat: "plans", kind: "plans", mode: "range",
    title: "Pauses and skipped visits",
    help: "Members who paused their plan and visits that were skipped.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const bks = bucketsFor(r.start, r.end);
      const pauses = d.history.filter((h) => h.new_status === "paused");
      const skips = d.visits.filter((v) => ["skipped", "declined"].includes(v.status));
      const skipWhen = (v: any) => v.scheduled_start || v.updated_at;
      const p = pauses.filter((h) => t.within(h.changed_at, r.start, r.end)), pp = pauses.filter((h) => t.within(h.changed_at, r.prevStart, r.prevEnd));
      const s = skips.filter((v) => t.within(skipWhen(v), r.start, r.end)), sp = skips.filter((v) => t.within(skipWhen(v), r.prevStart, r.prevEnd));
      return {
        stats: [
          { label: "Plans paused", value: p.length, fmt: "count", prev: pp.length, lowerIsBetter: true },
          { label: "Visits skipped", value: s.length, fmt: "count", prev: sp.length, lowerIsBetter: true },
          { label: "Paused now", value: d.members.filter((m) => isPlanMember(m) && m.status === "paused").length, fmt: "count" },
        ],
        chart: {
          type: "time", labels: bks.map((b) => b.label), fmt: "count",
          series: [
            { name: "Paused", values: t.series(p, (h) => h.changed_at, () => 1, bks), tone: "main" },
            { name: "Skipped visits", values: t.series(s, skipWhen, () => 1, bks), tone: "second" },
          ],
        },
        columns: [
          { key: "date", label: "Date", fmt: "date" },
          { key: "customer", label: "Member" },
          { key: "what", label: "What happened" },
        ],
        rows: [
          ...p.map((h) => ({ date: ctx.dayKey(h.changed_at), customer: nameOf(t.member(h.member_id)), what: "Paused plan", _open: memberOpen(t.member(h.member_id)) })),
          ...s.map((v) => ({ date: ctx.dayKey(skipWhen(v)), customer: nameOf(t.member(v.member_id)), what: "Skipped visit", _open: { section: "Members", memberId: v.member_id, tab: "Visits" } })),
        ].sort((a, b) => b.date.localeCompare(a.date)),
        empty: "No pauses or skipped visits in these dates.",
      };
    },
  },
  {
    id: "ltv", cat: "plans", kind: "plans", mode: "now",
    title: "Lifetime value",
    help: "What a member pays you over the whole time they stay.",
    run(d, _r, ctx) {
      const t = makeTools(d, ctx);
      const planPays = t.paid.filter((p) => isPlanMember(t.member(p.member_id)));
      const groups = new Map<string, any[]>();
      for (const p of planPays) if (p.member_id) groups.set(p.member_id, [...(groups.get(p.member_id) || []), p]);
      const rows = [...groups.entries()]
        .map(([id, list]) => {
          const m = t.member(id);
          const first = list.map((p) => ctx.dayKey(payWhen(p))).sort()[0];
          const stopped = ["cancelled", "paused"].includes(m?.status);
          const last = stopped ? list.map((p) => ctx.dayKey(payWhen(p))).sort().at(-1)! : ctx.todayKey;
          const months = Math.max(1, Math.round(daysBetween(first, last) / 30.44));
          return { customer: nameOf(m), status: titleCase(m?.status || ""), since: first, months, paid: sum(list, (p) => num(p.amount)), _open: memberOpen(m) };
        })
        .sort((a, b) => b.paid - a.paid);
      const totalPaid = sum(rows, (x) => x.paid);
      const avgMonths = rows.length ? sum(rows, (x) => x.months) / rows.length : 0;
      const perMonth = sum(rows, (x) => x.months) ? totalPaid / sum(rows, (x) => x.months) : 0;
      return {
        stats: [
          { label: "Paid per member so far", value: rows.length ? totalPaid / rows.length : null, fmt: "money" },
          { label: "Average stay", value: rows.length ? avgMonths : null, fmt: "count" },
          { label: "Paid per member each month", value: rows.length ? perMonth : null, fmt: "money" },
        ],
        chart: { type: "bars", labels: rows.slice(0, 8).map((x) => x.customer), values: rows.slice(0, 8).map((x) => x.paid), fmt: "money" },
        columns: [
          { key: "customer", label: "Member" },
          { key: "status", label: "Status" },
          { key: "since", label: "First payment", fmt: "date" },
          { key: "months", label: "Months", fmt: "count" },
          { key: "paid", label: "Paid in total", fmt: "money" },
        ],
        rows,
        empty: "No plan payments yet.",
        note: "Average stay is in months. Counts payments recorded in the app.",
      };
    },
  },
  {
    id: "plan_sales", cat: "plans", kind: "plans", mode: "range",
    title: "Plan agreements sent and signed",
    help: "Agreements you sent, how many got signed and your close rate.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const bks = bucketsFor(r.start, r.end);
      const sent = d.agreements.filter((a) => t.within(a.sent_at, r.start, r.end));
      const sentP = d.agreements.filter((a) => t.within(a.sent_at, r.prevStart, r.prevEnd));
      const won = (l: any[]) => l.filter((a) => a.status === "accepted").length;
      return {
        stats: [
          { label: "Sent", value: sent.length, fmt: "count", prev: sentP.length },
          { label: "Signed", value: won(sent), fmt: "count", prev: won(sentP) },
          { label: "Close rate", value: rate(won(sent), sent.length), fmt: "pct", prev: rate(won(sentP), sentP.length) },
          { label: "Waiting to be signed now", value: d.agreements.filter((a) => ["sent", "viewed"].includes(a.status)).length, fmt: "count" },
        ],
        chart: {
          type: "time", labels: bks.map((b) => b.label), fmt: "count",
          series: [
            { name: "Sent", values: t.series(sent, (a) => a.sent_at, () => 1, bks), tone: "main" },
            { name: "Signed", values: t.series(sent.filter((a) => a.status === "accepted"), (a) => a.sent_at, () => 1, bks), tone: "second" },
          ],
        },
        columns: [
          { key: "date", label: "Sent", fmt: "date" },
          { key: "customer", label: "Member" },
          { key: "plan", label: "Agreement" },
          { key: "status", label: "Status" },
          { key: "monthly", label: "Per month", fmt: "money" },
        ],
        rows: sent
          .sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at)))
          .map((a) => ({ date: ctx.dayKey(a.sent_at), customer: nameOf(t.member(a.member_id)), plan: a.title || "", status: a.status === "accepted" ? "Signed" : titleCase(a.status), monthly: monthly(a), _open: { section: "Agreements", memberId: a.member_id } })),
        empty: "No agreements sent in these dates.",
      };
    },
  },

  // ---- Sales
  {
    id: "estimates", cat: "sales", kind: "oneTime", mode: "range",
    title: "Estimates and close rate",
    help: "Estimates sent, approved and declined, and the value you won.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const bks = bucketsFor(r.start, r.end);
      const sent = d.estimates.filter((e) => t.within(e.sent_at, r.start, r.end));
      const sentP = d.estimates.filter((e) => t.within(e.sent_at, r.prevStart, r.prevEnd));
      const won = (l: any[]) => l.filter((e) => e.status === "approved");
      const lost = (l: any[]) => l.filter((e) => e.status === "declined");
      const close = (l: any[]) => rate(won(l).length, won(l).length + lost(l).length);
      return {
        stats: [
          { label: "Sent", value: sent.length, fmt: "count", prev: sentP.length },
          { label: "Approved", value: won(sent).length, fmt: "count", prev: won(sentP).length },
          { label: "Close rate", value: close(sent), fmt: "pct", prev: close(sentP) },
          { label: "Value approved", value: sum(won(sent), ctx.estimateValue), fmt: "money", prev: sum(won(sentP), ctx.estimateValue) },
        ],
        chart: {
          type: "time", labels: bks.map((b) => b.label), fmt: "count",
          series: [
            { name: "Sent", values: t.series(sent, (e) => e.sent_at, () => 1, bks), tone: "main" },
            { name: "Approved", values: t.series(won(sent), (e) => e.sent_at, () => 1, bks), tone: "second" },
          ],
        },
        columns: [
          { key: "number", label: "Estimate" },
          { key: "customer", label: "Customer" },
          { key: "date", label: "Sent", fmt: "date" },
          { key: "status", label: "Status" },
          { key: "value", label: "Value", fmt: "money" },
        ],
        rows: sent
          .sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at)))
          .map((e) => ({ number: `#${e.number ?? ""}`, customer: nameOf(t.member(e.member_id)), date: ctx.dayKey(e.sent_at), status: titleCase(e.status), value: ctx.estimateValue(e), _open: { section: "Estimates", recordId: e.id } })),
        empty: "No estimates sent in these dates.",
        note: "Close rate counts estimates that got an answer.",
      };
    },
  },
  {
    id: "avg_job", cat: "sales", kind: "oneTime", mode: "range",
    title: "Average job",
    help: "One-time jobs done, what they were worth and your average ticket.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const bks = bucketsFor(r.start, r.end);
      const done = (s: string, e: string) => d.jobs.filter((j) => j.status === "completed" && t.within(j.completed_at || j.scheduled_start, s, e));
      const list = done(r.start, r.end), prev = done(r.prevStart, r.prevEnd);
      const avg = (l: any[]) => (l.length ? sum(l, (j) => num(j.total)) / l.length : null);
      const when = (j: any) => j.completed_at || j.scheduled_start;
      const totals = t.series(list, when, (j) => num(j.total), bks), counts = t.series(list, when, () => 1, bks);
      return {
        stats: [
          { label: "Average job", value: avg(list), fmt: "money", prev: avg(prev) },
          { label: "Jobs done", value: list.length, fmt: "count", prev: prev.length },
          { label: "Value of jobs done", value: sum(list, (j) => num(j.total)), fmt: "money", prev: sum(prev, (j) => num(j.total)) },
        ],
        chart: { type: "time", labels: bks.map((b) => b.label), series: [{ name: "Average job", values: totals.map((v, i) => (counts[i] ? v / counts[i] : 0)) }], fmt: "money" },
        columns: [
          { key: "date", label: "Done", fmt: "date" },
          { key: "customer", label: "Customer" },
          { key: "job", label: "Job" },
          { key: "tech", label: "Technician" },
          { key: "total", label: "Total", fmt: "money" },
        ],
        rows: list
          .sort((a, b) => String(when(b)).localeCompare(String(when(a))))
          .map((j) => ({ date: ctx.dayKey(when(j)), customer: nameOf(t.member(j.member_id)), job: j.title || "", tech: j.technician_name || "", total: num(j.total), _open: { section: "Jobs", recordId: j.id } })),
        empty: "No one-time jobs done in these dates.",
      };
    },
  },
  {
    id: "by_service", cat: "sales", kind: "shared", mode: "range",
    title: "Revenue by service",
    help: "Which services bring in the most, from paid invoices, plus plan payments.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const paidInv = d.invoices.filter((i) => i.status === "paid" && t.within(i.paid_at, r.start, r.end));
      const totals = new Map<string, { amount: number; count: number }>();
      const add = (name: string, amount: number) => {
        const cur = totals.get(name) || { amount: 0, count: 0 };
        totals.set(name, { amount: cur.amount + amount, count: cur.count + 1 });
      };
      for (const inv of paidInv) for (const it of Array.isArray(inv.items) ? inv.items : []) add(String(it.name || "Other").trim() || "Other", lineTotal(it));
      const planPaid = t.paid.filter((p) => !p.invoice_id && !p.job_id && ["setup", "recurring"].includes(p.kind) && t.within(payWhen(p), r.start, r.end));
      if (planPaid.length) totals.set(ctx.programName ? `${ctx.programName} payments` : "Service plan payments", { amount: sum(planPaid, (p) => num(p.amount)), count: planPaid.length });
      const rows = [...totals.entries()].map(([service, x]) => ({ service, count: x.count, amount: x.amount })).sort((a, b) => b.amount - a.amount);
      const total = sum(rows, (x) => x.amount);
      const top = rows.slice(0, 8);
      return {
        stats: [
          { label: "Total", value: total, fmt: "money" },
          { label: "Top service", value: top[0]?.amount ?? null, fmt: "money" },
          { label: "Services sold", value: rows.length, fmt: "count" },
        ],
        chart: { type: "bars", labels: top.map((x) => x.service), values: top.map((x) => x.amount), fmt: "money" },
        columns: [
          { key: "service", label: "Service" },
          { key: "count", label: "Times sold", fmt: "count" },
          { key: "amount", label: "Revenue", fmt: "money", primary: true },
          { key: "share", label: "Share", fmt: "pct" },
        ],
        rows: rows.map((x) => ({ ...x, share: total ? x.amount / total : 0 })),
        empty: "No paid invoices or plan payments in these dates.",
        note: top[0] ? `Top service: ${top[0].service}. Invoice lines are before discounts and tax.` : "Invoice lines are before discounts and tax.",
      };
    },
  },
  {
    id: "deposits", cat: "sales", kind: "oneTime", mode: "range",
    title: "Deposits",
    help: "Deposits customers paid when they approved an estimate.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const bks = bucketsFor(r.start, r.end);
      const all = d.jobs.filter((j) => num(j.deposit_paid) > 0 && j.deposit_paid_at);
      const list = all.filter((j) => t.within(j.deposit_paid_at, r.start, r.end)), prev = all.filter((j) => t.within(j.deposit_paid_at, r.prevStart, r.prevEnd));
      const waiting = d.jobs.filter((j) => num(j.deposit_due) > num(j.deposit_paid) && !["cancelled", "completed"].includes(j.status));
      return {
        stats: [
          { label: "Deposits paid", value: sum(list, (j) => num(j.deposit_paid)), fmt: "money", prev: sum(prev, (j) => num(j.deposit_paid)) },
          { label: "Jobs with a deposit", value: list.length, fmt: "count", prev: prev.length },
          { label: "Deposits still owed now", value: sum(waiting, (j) => num(j.deposit_due) - num(j.deposit_paid)), fmt: "money" },
        ],
        chart: { type: "time", labels: bks.map((b) => b.label), series: [{ name: "Deposits", values: t.series(list, (j) => j.deposit_paid_at, (j) => num(j.deposit_paid), bks) }], fmt: "money" },
        columns: [
          { key: "date", label: "Paid", fmt: "date" },
          { key: "customer", label: "Customer" },
          { key: "job", label: "Job" },
          { key: "deposit", label: "Deposit", fmt: "money" },
          { key: "total", label: "Job total", fmt: "money" },
        ],
        rows: list.map((j) => ({ date: ctx.dayKey(j.deposit_paid_at), customer: nameOf(t.member(j.member_id)), job: j.title || "", deposit: num(j.deposit_paid), total: num(j.total), _open: { section: "Jobs", recordId: j.id } })),
        empty: "No deposits paid in these dates.",
      };
    },
  },

  // ---- Leads
  {
    id: "lead_sources", cat: "leads", kind: "shared", mode: "range",
    title: "Leads by source",
    help: "Where your leads came from (Facebook, your quote form, referrals…) and how many you won.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const list = d.leads.filter((l) => t.within(l.created_at, r.start, r.end));
      const prev = d.leads.filter((l) => t.within(l.created_at, r.prevStart, r.prevEnd));
      const groups = new Map<string, any[]>();
      for (const l of list) groups.set(t.leadSource(l), [...(groups.get(t.leadSource(l)) || []), l]);
      const rows = [...groups.entries()]
        .map(([source, l]) => ({ source, leads: l.length, won: l.filter((x) => x.status === "won").length, winRate: rate(l.filter((x) => x.status === "won").length, l.length) ?? 0, _open: { section: "Leads" } }))
        .sort((a, b) => b.leads - a.leads);
      const won = (l: any[]) => l.filter((x) => x.status === "won").length;
      return {
        stats: [
          { label: "Leads", value: list.length, fmt: "count", prev: prev.length },
          { label: "Won", value: won(list), fmt: "count", prev: won(prev) },
          { label: "Win rate", value: rate(won(list), list.length), fmt: "pct", prev: rate(won(prev), prev.length) },
        ],
        chart: { type: "bars", labels: rows.map((x) => x.source), values: rows.map((x) => x.leads), fmt: "count" },
        columns: [
          { key: "source", label: "Source" },
          { key: "leads", label: "Leads", fmt: "count", primary: true },
          { key: "won", label: "Won", fmt: "count" },
          { key: "winRate", label: "Win rate", fmt: "pct" },
        ],
        rows,
        empty: "No leads came in during these dates.",
      };
    },
  },
  {
    id: "lead_conversion", cat: "leads", kind: "shared", mode: "range",
    title: "Lead conversion",
    help: "How far the leads that came in got: contacted, quoted, won or lost.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const list = d.leads.filter((l) => t.within(l.created_at, r.start, r.end));
      const prev = d.leads.filter((l) => t.within(l.created_at, r.prevStart, r.prevEnd));
      const stages = ["new", "contacted", "quoted", "won", "lost"];
      const won = (l: any[]) => l.filter((x) => x.status === "won");
      const days = (l: any[]) => {
        const w = won(l).filter((x) => x.won_at);
        return w.length ? sum(w, (x) => Math.max(0, daysBetween(ctx.dayKey(x.created_at), ctx.dayKey(x.won_at)))) / w.length : null;
      };
      return {
        stats: [
          { label: "Leads", value: list.length, fmt: "count", prev: prev.length },
          { label: "Became customers", value: rate(won(list).length, list.length), fmt: "pct", prev: rate(won(prev).length, prev.length) },
          { label: "Days to win", value: days(list), fmt: "days", prev: days(prev), lowerIsBetter: true },
        ],
        chart: { type: "bars", labels: stages.map(titleCase), values: stages.map((s) => list.filter((l) => l.status === s).length), fmt: "count" },
        columns: [
          { key: "date", label: "Came in", fmt: "date" },
          { key: "name", label: "Lead" },
          { key: "source", label: "Source" },
          { key: "status", label: "Where it is" },
        ],
        rows: list
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
          .map((l) => ({ date: ctx.dayKey(l.created_at), name: nameOf(l), source: t.leadSource(l), status: titleCase(l.status), _open: l.member_id ? memberOpen(t.member(l.member_id)) : { section: "Leads" } })),
        empty: "No leads came in during these dates.",
      };
    },
  },
  {
    id: "campaigns", cat: "leads", kind: "shared", mode: "range",
    title: "Campaigns",
    help: "Text blasts and email deals you sent, and people who opted out.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const when = (c: any) => c.started_at || c.scheduled_at || c.created_at;
      const done = (s: string, e: string) => d.campaigns.filter((c) => c.kind !== "opt_in_request" && ["sent", "sending"].includes(c.status) && t.within(when(c), s, e));
      const list = done(r.start, r.end), prev = done(r.prevStart, r.prevEnd);
      const outs = (s: string, e: string) =>
        d.prefs.filter((p) => (p.marketing_sms_status === "opted_out" && t.within(p.marketing_sms_at, s, e)) || (p.marketing_email_status === "unsubscribed" && t.within(p.marketing_email_at, s, e))).length;
      return {
        stats: [
          { label: "Campaigns sent", value: list.length, fmt: "count", prev: prev.length },
          { label: "Messages delivered", value: sum(list, (c) => num(c.sent_count)), fmt: "count", prev: sum(prev, (c) => num(c.sent_count)) },
          { label: "Opted out", value: outs(r.start, r.end), fmt: "count", prev: outs(r.prevStart, r.prevEnd), lowerIsBetter: true },
        ],
        chart: { type: "bars", labels: list.map((c) => c.name), values: list.map((c) => num(c.sent_count)), fmt: "count" },
        columns: [
          { key: "date", label: "Sent", fmt: "date" },
          { key: "name", label: "Campaign" },
          { key: "channel", label: "Type" },
          { key: "sent", label: "Delivered", fmt: "count", primary: true },
          { key: "failed", label: "Failed", fmt: "count" },
          { key: "skipped", label: "Left out", fmt: "count" },
        ],
        rows: list.map((c) => ({ date: ctx.dayKey(when(c)), name: c.name, channel: c.channel === "sms" ? "Text" : "Email", sent: num(c.sent_count), failed: num(c.failed_count), skipped: num(c.skipped_count), _open: { section: "Campaigns" } })),
        empty: "No campaigns sent in these dates.",
        note: "Link clicks aren't tracked yet.",
      };
    },
  },

  // ---- Team
  {
    id: "done_missed", cat: "team", kind: "shared", mode: "range",
    title: "Visits and jobs done vs missed",
    help: "Work finished on time and stops that were missed on their day.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const bks = bucketsFor(r.start, r.end);
      const work = [...d.visits.map((v) => ({ ...v, _kind: "Visit" })), ...d.jobs.map((j) => ({ ...j, _kind: "Job" }))];
      const doneWhen = (v: any) => v.completed_at || v.scheduled_start;
      const done = (s: string, e: string) => work.filter((v) => v.status === "completed" && t.within(doneWhen(v), s, e));
      const missed = (s: string, e: string) => work.filter((v) => t.isMissed(v) && t.within(v.scheduled_start, s, e));
      const dn = done(r.start, r.end), ms = missed(r.start, r.end), dp = done(r.prevStart, r.prevEnd), mp = missed(r.prevStart, r.prevEnd);
      return {
        stats: [
          { label: "Done", value: dn.length, fmt: "count", prev: dp.length },
          { label: "Missed", value: ms.length, fmt: "count", prev: mp.length, lowerIsBetter: true },
          { label: "On-time rate", value: rate(dn.length, dn.length + ms.length), fmt: "pct", prev: rate(dp.length, dp.length + mp.length) },
        ],
        chart: {
          type: "time", labels: bks.map((b) => b.label), fmt: "count",
          series: [
            { name: "Done", values: t.series(dn, doneWhen, () => 1, bks), tone: "main" },
            { name: "Missed", values: t.series(ms, (v) => v.scheduled_start, () => 1, bks), tone: "second" },
          ],
        },
        columns: [
          { key: "date", label: "Day", fmt: "date" },
          { key: "customer", label: "Customer" },
          { key: "kind", label: "Type" },
          { key: "tech", label: "Technician" },
          { key: "result", label: "Result" },
        ],
        rows: [...ms.map((v) => ({ v, result: "Missed" })), ...dn.map((v) => ({ v, result: "Done" }))]
          .map(({ v, result }) => ({ date: ctx.dayKey(result === "Done" ? doneWhen(v) : v.scheduled_start), customer: nameOf(t.member(v.member_id)), kind: v._kind, tech: v.technician_name || "", result, _open: v._kind === "Job" ? { section: "Jobs", recordId: v.id } : { section: "Members", memberId: v.member_id, tab: "Visits" } }))
          .sort((a, b) => (a.result === b.result ? b.date.localeCompare(a.date) : a.result === "Missed" ? -1 : 1)),
        empty: "No visits or jobs in these dates.",
        note: "Missed means the day passed and it wasn't marked done.",
      };
    },
  },
  {
    id: "techs", cat: "team", kind: "shared", mode: "range",
    title: "Technician numbers",
    help: "Per technician: visits and jobs done, missed, on-time rate and one-time job revenue.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const work = [...d.visits.map((v) => ({ ...v, _kind: "visit" })), ...d.jobs.map((j) => ({ ...j, _kind: "job" }))];
      const key = (s?: string | null) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
      const names = new Map<string, string>();
      for (const tech of d.technicians) if (tech.active !== false && tech.full_name) names.set(key(tech.full_name), tech.full_name.trim());
      for (const v of work) if (v.technician_name && t.within(v.scheduled_start || v.completed_at, r.start, r.end)) names.set(key(v.technician_name), v.technician_name.trim());
      const rows = [...names.entries()]
        .map(([k, name]) => {
          const mine = work.filter((v) => key(v.technician_name) === k);
          const done = mine.filter((v) => v.status === "completed" && t.within(v.completed_at || v.scheduled_start, r.start, r.end));
          const miss = mine.filter((v) => t.isMissed(v) && t.within(v.scheduled_start, r.start, r.end)).length;
          const visits = done.filter((v) => v._kind === "visit").length, jobs = done.filter((v) => v._kind === "job");
          return { name, visits, jobs: jobs.length, revenue: sum(jobs, (j) => num(j.total)), missed: miss, onTime: rate(done.length, done.length + miss) };
        })
        .sort((a, b) => b.visits + b.jobs - (a.visits + a.jobs));
      return {
        stats: [
          { label: "Technicians working", value: rows.filter((x) => x.visits + x.jobs).length, fmt: "count" },
          { label: "Done by the team", value: sum(rows, (x) => x.visits + x.jobs), fmt: "count" },
          { label: "One-time job revenue", value: sum(rows, (x) => x.revenue), fmt: "money" },
        ],
        chart: { type: "bars", labels: rows.map((x) => x.name), values: rows.map((x) => x.visits + x.jobs), fmt: "count" },
        columns: [
          { key: "name", label: "Technician" },
          { key: "visits", label: "Visits done", fmt: "count", primary: true },
          { key: "jobs", label: "Jobs done", fmt: "count" },
          { key: "revenue", label: "Job revenue", fmt: "money" },
          { key: "missed", label: "Missed", fmt: "count" },
          { key: "onTime", label: "On-time", fmt: "pct" },
        ],
        rows: rows.map((x) => ({ ...x, _open: { section: "Team" } })),
        empty: "Add technicians in Settings > Team, or assign technicians to visits and jobs.",
        note: "Job revenue is the total of one-time jobs they finished. Plan visits are paid for by the plan.",
      };
    },
  },

  // ---- Customers
  {
    id: "new_customers", cat: "customers", kind: "shared", mode: "range",
    title: "New customers",
    help: "People added in these dates: plan members and one-time customers.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const bks = bucketsFor(r.start, r.end);
      const src = new Map(d.profiles.map((p) => [p.member_id, p.lead_source]));
      const added = (s: string, e: string) => d.members.filter((m) => t.within(m.created_at, s, e));
      const list = added(r.start, r.end), prev = added(r.prevStart, r.prevEnd);
      const plan = (l: any[]) => l.filter(isPlanMember), once = (l: any[]) => l.filter((m) => !isPlanMember(m));
      return {
        stats: [
          { label: "New customers", value: list.length, fmt: "count", prev: prev.length },
          { label: "Plan members", value: plan(list).length, fmt: "count", prev: plan(prev).length },
          { label: "One-time customers", value: once(list).length, fmt: "count", prev: once(prev).length },
        ],
        chart: {
          type: "time", labels: bks.map((b) => b.label), fmt: "count",
          series: [
            { name: "Plan members", values: t.series(plan(list), (m) => m.created_at, () => 1, bks), tone: "main" },
            { name: "One-time customers", values: t.series(once(list), (m) => m.created_at, () => 1, bks), tone: "second" },
          ],
        },
        columns: [
          { key: "date", label: "Added", fmt: "date" },
          { key: "customer", label: "Customer" },
          { key: "type", label: "Type" },
          { key: "source", label: "Lead source" },
        ],
        rows: list
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
          .map((m) => ({ date: ctx.dayKey(m.created_at), customer: nameOf(m), type: isPlanMember(m) ? "Plan member" : "One-time", source: src.get(m.id) || "", _open: memberOpen(m) })),
        empty: "No new customers in these dates.",
      };
    },
  },
  {
    id: "top_customers", cat: "customers", kind: "shared", mode: "range",
    title: "Top customers",
    help: "Who paid you the most in these dates.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const list = t.paid.filter((p) => p.member_id && t.within(payWhen(p), r.start, r.end));
      const groups = new Map<string, any[]>();
      for (const p of list) groups.set(p.member_id, [...(groups.get(p.member_id) || []), p]);
      const rows = [...groups.entries()]
        .map(([id, l]) => {
          const m = t.member(id);
          return { customer: nameOf(m), type: isPlanMember(m) ? "Plan member" : "One-time", payments: l.length, paid: sum(l, (p) => num(p.amount)), _open: memberOpen(m) };
        })
        .sort((a, b) => b.paid - a.paid);
      const total = sum(rows, (x) => x.paid);
      const top10 = sum(rows.slice(0, 10), (x) => x.paid);
      return {
        stats: [
          { label: "Paying customers", value: rows.length, fmt: "count" },
          { label: "Paid per customer", value: rows.length ? total / rows.length : null, fmt: "money" },
          { label: "Share from your top 10", value: rate(top10, total), fmt: "pct" },
        ],
        chart: { type: "bars", labels: rows.slice(0, 8).map((x) => x.customer), values: rows.slice(0, 8).map((x) => x.paid), fmt: "money" },
        columns: [
          { key: "customer", label: "Customer" },
          { key: "type", label: "Type" },
          { key: "payments", label: "Payments", fmt: "count" },
          { key: "paid", label: "Paid", fmt: "money" },
        ],
        rows,
        empty: "No payments in these dates.",
      };
    },
  },
  {
    id: "locations", cat: "customers", kind: "shared", mode: "now",
    title: "Where customers are",
    help: "Customers by city, so you can plan routes and target ads.",
    run(d, _r, ctx) {
      const t = makeTools(d, ctx);
      const primary = new Map<string, any>();
      for (const p of d.properties) if (!primary.has(p.member_id) || p.is_primary) primary.set(p.member_id, p);
      const paidBy = new Map<string, number>();
      for (const p of t.paid) if (p.member_id) paidBy.set(p.member_id, (paidBy.get(p.member_id) || 0) + num(p.amount));
      const groups = new Map<string, { customers: number; members: number; paid: number }>();
      for (const m of d.members.filter((x) => x.status !== "cancelled")) {
        const p = primary.get(m.id);
        const city = p?.city ? `${String(p.city).trim()}${p.state ? `, ${p.state}` : ""}` : "No address";
        const g = groups.get(city) || { customers: 0, members: 0, paid: 0 };
        groups.set(city, { customers: g.customers + 1, members: g.members + (isPlanMember(m) ? 1 : 0), paid: g.paid + (paidBy.get(m.id) || 0) });
      }
      const rows = [...groups.entries()].map(([city, g]) => ({ city, ...g })).sort((a, b) => b.customers - a.customers);
      return {
        stats: [
          { label: "Cities", value: rows.filter((x) => x.city !== "No address").length, fmt: "count" },
          { label: "Top city customers", value: rows[0]?.customers ?? null, fmt: "count" },
          { label: "Customers", value: sum(rows, (x) => x.customers), fmt: "count" },
        ],
        chart: { type: "bars", labels: rows.slice(0, 8).map((x) => x.city), values: rows.slice(0, 8).map((x) => x.customers), fmt: "count" },
        columns: [
          { key: "city", label: "City" },
          { key: "customers", label: "Customers", fmt: "count", primary: true },
          { key: "members", label: "Plan members", fmt: "count" },
          { key: "paid", label: "Paid in total", fmt: "money" },
        ],
        rows,
        empty: "No customers yet.",
        note: rows[0] ? `Most customers are in ${rows[0].city}. Uses each customer's main address and leaves out cancelled members.` : undefined,
      };
    },
  },
  {
    id: "reviews", cat: "customers", kind: "shared", mode: "range",
    title: "Google reviews",
    help: "Review requests you sent, how many people tapped them and reviews that came in.",
    run(d, r, ctx) {
      const t = makeTools(d, ctx);
      const bks = bucketsFor(r.start, r.end);
      const sentWhen = (q: any) => q.last_sent_at || q.created_at;
      const asked = (s: string, e: string) => d.requests.filter((q) => num(q.sent_count) > 0 && t.within(sentWhen(q), s, e));
      const got = (s: string, e: string) => d.reviews.filter((x) => !x.hidden && t.within(x.reviewed_at, s, e));
      const a = asked(r.start, r.end), ap = asked(r.prevStart, r.prevEnd), g = got(r.start, r.end), gp = got(r.prevStart, r.prevEnd);
      const avg = (l: any[]) => {
        const rated = l.filter((x) => x.rating);
        return rated.length ? sum(rated, (x) => num(x.rating)) / rated.length : null;
      };
      return {
        stats: [
          { label: "Requests sent", value: a.length, fmt: "count", prev: ap.length },
          { label: "Tapped the link", value: rate(a.filter((q) => q.clicked_at).length, a.length), fmt: "pct", prev: rate(ap.filter((q) => q.clicked_at).length, ap.length) },
          { label: "Reviews received", value: g.length, fmt: "count", prev: gp.length },
          { label: "Average stars", value: avg(g), fmt: "text", prev: avg(gp) },
        ],
        chart: {
          type: "time", labels: bks.map((b) => b.label), fmt: "count",
          series: [
            { name: "Requests sent", values: t.series(a, sentWhen, () => 1, bks), tone: "main" },
            { name: "Reviews", values: t.series(g, (x) => x.reviewed_at, () => 1, bks), tone: "second" },
          ],
        },
        columns: [
          { key: "date", label: "Date", fmt: "date" },
          { key: "author", label: "Reviewer" },
          { key: "stars", label: "Stars", fmt: "count" },
          { key: "source", label: "Where" },
        ],
        rows: g
          .sort((x, y) => String(y.reviewed_at).localeCompare(String(x.reviewed_at)))
          .map((x) => ({ date: ctx.dayKey(x.reviewed_at), author: x.author_name || "Anonymous", stars: x.rating, source: x.source === "google" ? "Google" : x.source_label || "Added by hand", _open: { section: "Reviews" } })),
        empty: "No reviews in these dates.",
      };
    },
  },
];

/** Reports this company can use (plans-only companies don't see invoice reports, and so on). */
export function reportsFor(features: { plans: boolean; oneTime: boolean }, cat?: CategoryId) {
  return REPORTS.filter((r) => (!cat || r.cat === cat) && (r.kind === "shared" || (r.kind === "plans" ? features.plans : features.oneTime)));
}
