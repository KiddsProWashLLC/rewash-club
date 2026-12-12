/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Builds one customer's activity timeline from the rows that already exist:
// texts, notes, estimates, jobs, invoices, payments, visits, plan agreements,
// touch-ups, tasks, files, status changes and the lead they came from.
// Pure (no imports) so node --test can check it.

export type ActivityKind = "message" | "note" | "sales" | "money" | "visit" | "plan" | "task" | "file" | "lead" | "status";
export type ActivityEvent = {
  id: string;
  at: string;
  kind: ActivityKind;
  icon: string;
  title: string;
  detail?: string;
  tone?: "ok" | "bad" | "warn" | "info";
  /** Where tapping it goes: an admin section and the record to open. */
  open?: { section: string; recordId?: string; memberId?: string; tab?: string };
};

export type ActivitySources = {
  messages?: any[];
  notes?: any[];
  estimates?: any[];
  jobs?: any[];
  invoices?: any[];
  payments?: any[];
  visits?: any[];
  agreements?: any[];
  touchups?: any[];
  tasks?: any[];
  files?: any[];
  statuses?: any[];
  leads?: any[];
};

const dollars = (n: unknown) => `$${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const clip = (s: unknown, n = 160) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const human = (s: unknown) => String(s || "").replace(/_/g, " ");

export function buildActivity(src: ActivitySources, memberId?: string): ActivityEvent[] {
  const out: ActivityEvent[] = [];
  const push = (e: ActivityEvent | null | false | undefined) => {
    if (e && e.at) out.push(e);
  };

  for (const m of src.messages || []) {
    const inbound = m.direction ? m.direction === "inbound" : m.sender_type === "member";
    const internal = m.direction === "internal";
    const via = m.channel === "sms" ? "Text" : "Portal message";
    push({
      id: `msg:${m.id}`,
      at: m.created_at,
      kind: "message",
      icon: "chat",
      title: internal ? "Internal note in the conversation" : inbound ? `${via} from them` : `${via} sent${m.message_type === "automated" ? " (automatic)" : ""}`,
      detail: clip(m.body),
      tone: m.provider_status === "failed" || m.provider_status === "undelivered" ? "bad" : undefined,
      open: { section: "Inbox", memberId },
    });
  }

  for (const n of src.notes || [])
    push({ id: `note:${n.id}`, at: n.created_at, kind: "note", icon: "clipboard", title: `${n.pinned ? "Pinned note" : "Note"}${n.created_by_name ? ` by ${n.created_by_name}` : ""}`, detail: clip(n.body, 240) });

  for (const e of src.estimates || []) {
    const name = `Estimate #${e.number ?? "—"}${e.title ? ` · ${e.title}` : ""}`;
    const open = { section: "Estimates", recordId: e.id };
    push({ id: `est:${e.id}:c`, at: e.created_at, kind: "sales", icon: "clipboard", title: `${name} created`, open });
    push(e.sent_at && { id: `est:${e.id}:s`, at: e.sent_at, kind: "sales", icon: "mail", title: `${name} sent`, open });
    push(e.viewed_at && { id: `est:${e.id}:v`, at: e.viewed_at, kind: "sales", icon: "clipboard", title: `${name} opened by them`, tone: "info", open });
    push(
      e.approved_at && {
        id: `est:${e.id}:a`,
        at: e.approved_at,
        kind: "sales",
        icon: "check",
        title: `${name} approved`,
        detail: [e.signer_name ? `Signed by ${e.signer_name}` : "", e.chosen_total != null ? dollars(e.chosen_total) : ""].filter(Boolean).join(" · "),
        tone: "ok",
        open,
      },
    );
    push(e.declined_at && { id: `est:${e.id}:d`, at: e.declined_at, kind: "sales", icon: "close", title: `${name} declined`, detail: clip(e.decline_reason), tone: "bad", open });
  }

  for (const j of src.jobs || []) {
    const name = j.title || "One-time job";
    const open = { section: "Jobs", recordId: j.id };
    push({ id: `job:${j.id}:c`, at: j.created_at, kind: "sales", icon: "briefcase", title: `Job added: ${name}`, detail: j.scheduled_start ? `Booked for ${new Date(j.scheduled_start).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : undefined, open });
    push(j.completed_at && { id: `job:${j.id}:d`, at: j.completed_at, kind: "sales", icon: "check", title: `Job done: ${name}`, detail: [j.technician_name, j.total != null ? dollars(j.total) : ""].filter(Boolean).join(" · "), tone: "ok", open });
    push(j.status === "cancelled" && { id: `job:${j.id}:x`, at: j.updated_at, kind: "sales", icon: "close", title: `Job cancelled: ${name}`, tone: "bad", open });
  }

  for (const i of src.invoices || []) {
    const name = `Invoice #${i.number ?? "—"}`;
    const open = { section: "Invoices", recordId: i.id };
    push(i.sent_at && { id: `inv:${i.id}:s`, at: i.sent_at, kind: "sales", icon: "receipt", title: `${name} sent`, detail: dollars(i.total), open });
    push(i.viewed_at && { id: `inv:${i.id}:v`, at: i.viewed_at, kind: "sales", icon: "receipt", title: `${name} opened by them`, tone: "info", open });
    push(i.paid_at && { id: `inv:${i.id}:p`, at: i.paid_at, kind: "money", icon: "money", title: `${name} paid in full`, detail: [dollars(i.total), i.paid_method ? `by ${i.paid_method}` : ""].filter(Boolean).join(" "), tone: "ok", open });
    push(i.voided_at && { id: `inv:${i.id}:x`, at: i.voided_at, kind: "sales", icon: "close", title: `${name} voided`, open });
  }

  for (const p of src.payments || []) {
    const ok = p.status === "paid";
    push({
      id: `pay:${p.id}`,
      at: p.paid_at || p.created_at,
      kind: "money",
      icon: "money",
      title: ok ? `Payment received ${dollars(p.amount)}` : p.status === "failed" ? `Payment failed ${dollars(p.amount)}` : p.status === "refunded" ? `Refunded ${dollars(p.amount)}` : `Payment ${human(p.status)} ${dollars(p.amount)}`,
      detail: clip([p.method && p.method !== "card" ? `By ${p.method}` : "", p.description, p.failure_message].filter(Boolean).join(" · ")),
      tone: ok ? "ok" : p.status === "failed" ? "bad" : undefined,
      open: p.invoice_id ? { section: "Invoices", recordId: p.invoice_id } : undefined,
    });
  }

  for (const v of src.visits || []) {
    if (!v.scheduled_start) continue;
    if (v.status === "completed")
      push({ id: `visit:${v.id}`, at: v.completed_at || v.scheduled_start, kind: "visit", icon: "drop", title: `Visit done${v.title ? `: ${v.title}` : ""}`, detail: [v.technician_name, clip(v.technician_note, 120)].filter(Boolean).join(" · "), tone: "ok", open: { section: "Members", memberId, tab: "Visits" } });
    else if (v.status === "missed")
      push({ id: `visit:${v.id}`, at: v.scheduled_start, kind: "visit", icon: "drop", title: "Visit missed", detail: v.title, tone: "bad", open: { section: "Members", memberId, tab: "Visits" } });
  }

  for (const a of src.agreements || []) {
    const name = a.title || "Plan agreement";
    push(a.sent_at && { id: `agr:${a.id}:s`, at: a.sent_at, kind: "plan", icon: "agreement", title: `${name} sent`, open: { section: "Members", memberId, tab: "Agreements" } });
    push(a.accepted_at && { id: `agr:${a.id}:a`, at: a.accepted_at, kind: "plan", icon: "check", title: `${name} signed`, detail: a.accepted_by_name ? `By ${a.accepted_by_name}` : undefined, tone: "ok", open: { section: "Members", memberId, tab: "Agreements" } });
  }

  for (const t of src.touchups || [])
    push({ id: `tu:${t.id}`, at: t.created_at, kind: "visit", icon: "wrench", title: `Touch-up requested: ${t.issue_type || "issue"}`, detail: clip(t.description, 140), tone: "warn", open: { section: "Members", memberId, tab: "Touch-Ups" } });

  for (const t of src.tasks || []) {
    push({ id: `task:${t.id}:c`, at: t.created_at, kind: "task", icon: "task", title: `Task added: ${t.title}`, detail: [t.assigned_name ? `For ${t.assigned_name}` : "", t.created_by_name ? `by ${t.created_by_name}` : ""].filter(Boolean).join(" ") || undefined });
    push(t.done_at && { id: `task:${t.id}:d`, at: t.done_at, kind: "task", icon: "check", title: `Task done: ${t.title}`, detail: t.done_by_name ? `By ${t.done_by_name}` : undefined, tone: "ok" });
  }

  for (const f of src.files || []) push({ id: `file:${f.id}`, at: f.created_at, kind: "file", icon: "file", title: `File uploaded: ${f.name}`, detail: f.created_by_name ? `By ${f.created_by_name}` : undefined });

  for (const s of src.statuses || [])
    push({ id: `st:${s.id}`, at: s.changed_at, kind: "status", icon: "sparkle", title: s.old_status ? `Status changed from ${human(s.old_status)} to ${human(s.new_status)}` : `Status set to ${human(s.new_status)}`, tone: s.new_status === "cancelled" ? "bad" : undefined });

  for (const l of src.leads || [])
    push({ id: `lead:${l.id}`, at: l.created_at, kind: "lead", icon: "funnel", title: `Came in as a lead${l.lead_source ? ` from ${l.lead_source}` : ""}`, detail: clip([(l.services || []).join(", "), l.message].filter(Boolean).join(" · "), 160) || undefined, open: { section: "Leads", recordId: l.id } });

  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)) || a.id.localeCompare(b.id));
}

/** Which filter chip an event belongs to. */
export const ACTIVITY_FILTERS: [key: string, label: string, kinds: ActivityKind[]][] = [
  ["all", "All", []],
  ["message", "Texts", ["message"]],
  ["note", "Notes", ["note"]],
  ["sales", "Estimates & jobs", ["sales", "lead"]],
  ["money", "Payments", ["money"]],
  ["visit", "Visits", ["visit", "plan", "status"]],
  ["task", "Tasks & files", ["task", "file"]],
];

/** "Today", "Yesterday", or a date, for grouping. */
export function dayHeading(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const key = (x: Date) => x.toLocaleDateString("en-CA");
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (key(d) === key(now)) return "Today";
  if (key(d) === key(y)) return "Yesterday";
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}
