"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Automatic follow-ups for estimates nobody answered and invoices past due:
// the company's settings card (Settings > Price book) and the small status
// box on each estimate and invoice. The sending itself happens in the
// sales-followups edge function; both use _shared/followups.mjs.
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import {
  cleanDays,
  cleanSettings,
  DEFAULT_FOLLOWUPS,
  describeDays,
  followupState,
  followupSummary,
  localParts,
  type FollowupSettings,
} from "../supabase/functions/_shared/followups.mjs";
import "./followups.css";

export const FOLLOWUPS_SQL = "supabase/migrations/20270105100000_sales_followups.sql";

const ZONES: [string, string][] = [
  ["America/New_York", "Eastern"],
  ["America/Chicago", "Central"],
  ["America/Denver", "Mountain"],
  ["America/Phoenix", "Arizona"],
  ["America/Los_Angeles", "Pacific"],
  ["America/Anchorage", "Alaska"],
  ["Pacific/Honolulu", "Hawaii"],
];
const hourLabel = (h: number) => `${h % 12 || 12}:00 ${h < 12 ? "AM" : "PM"}`;
const longDay = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** The company's follow-up settings, or the defaults (off). `missing` = the database update hasn't run. */
export function useFollowupSettings(organizationId: string) {
  const [settings, setSettings] = useState<FollowupSettings>(() => cleanSettings(null));
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    db.from("organization_followup_settings")
      .select("*")
      .eq("organization_id", organizationId)
      .maybeSingle()
      .then(({ data, error }) => {
        setMissing(Boolean(error));
        setSettings(cleanSettings(data));
      });
  }, [organizationId]);
  return { settings, missing };
}

const CHANNEL_OPTIONS = (
  <>
    <option value="both">Email and text</option>
    <option value="email">Email only</option>
    <option value="text">Text only</option>
  </>
);

/** Settings > Price book: Automatic follow-ups. */
export function FollowupSettingsCard({ organizationId, showToast }: { organizationId: string; showToast: (s: string) => void }) {
  const [form, setForm] = useState<any>(null),
    [missing, setMissing] = useState(false),
    [saving, setSaving] = useState(false),
    [records, setRecords] = useState<{ estimates: any[]; invoices: any[] }>({ estimates: [], invoices: [] });
  useEffect(() => {
    db.from("organization_followup_settings")
      .select("*")
      .eq("organization_id", organizationId)
      .maybeSingle()
      .then(({ data, error }) => {
        setMissing(Boolean(error));
        const s = cleanSettings(data);
        setForm({ ...s, estimate_days: s.estimate_days.join(", "), invoice_days: s.invoice_days.join(", ") });
      });
    // What's open now, to say what would go out at the next send time.
    Promise.all([
      db.from("estimates").select("*").eq("organization_id", organizationId).in("status", ["sent", "viewed"]).limit(1000),
      db.from("invoices").select("*").eq("organization_id", organizationId).in("status", ["sent", "viewed"]).limit(1000),
    ]).then(([e, i]) => setRecords({ estimates: e.data || [], invoices: i.data || [] }));
  }, [organizationId]);
  const clean = useMemo(() => (form ? cleanSettings(form) : null), [form]);
  if (!form || !clean) return null;
  const set = (k: string, v: unknown) => setForm((f: any) => ({ ...f, [k]: v }));
  const today = localParts(new Date(), clean.time_zone).day;
  const dueNow = (kind: "estimate" | "invoice", rows: any[]) => rows.filter((r) => followupState(kind, r, clean, today).dueStep !== null).length;
  const waitingEstimates = dueNow("estimate", records.estimates);
  const waitingInvoices = dueNow("invoice", records.invoices);
  const waiting = [
    waitingEstimates ? `${waitingEstimates} estimate${waitingEstimates === 1 ? "" : "s"}` : "",
    waitingInvoices ? `${waitingInvoices} invoice${waitingInvoices === 1 ? "" : "s"}` : "",
  ].filter(Boolean);

  const save = async () => {
    if (clean.estimates_enabled && !clean.estimate_days.length) return showToast("Add at least one day for estimate follow-ups, like 3, 7.");
    if (clean.invoices_enabled && !clean.invoice_days.length) return showToast("Add at least one day for invoice follow-ups, like 1, 7, 14.");
    setSaving(true);
    const { error } = await db.from("organization_followup_settings").upsert(
      { organization_id: organizationId, ...clean, updated_at: new Date().toISOString() },
      { onConflict: "organization_id" },
    );
    setSaving(false);
    if (error)
      return showToast(
        /organization_followup_settings/.test(error.message || "") || error.code === "42P01"
          ? `Follow-ups need a quick database update first: run ${FOLLOWUPS_SQL} in Supabase, then save again.`
          : `Follow-up settings could not be saved: ${error.message}`,
      );
    setForm({ ...clean, estimate_days: clean.estimate_days.join(", "), invoice_days: clean.invoice_days.join(", ") });
    showToast(
      clean.estimates_enabled || clean.invoices_enabled
        ? `Follow-ups saved. They go out from ${hourLabel(clean.send_hour)}.`
        : "Follow-up settings saved. Follow-ups are off.",
    );
  };

  return (
    <section className="ds-card fu-settings" id="automatic-follow-ups">
      <div className="ds-card-head">
        <h2>Automatic follow-ups</h2>
      </div>
      <div className="ds-card-body">
        {missing && <p className="sales-warn">Follow-ups need a database update: run {FOLLOWUPS_SQL} in Supabase.</p>}
        <p className="ds-note fu-lead">
          Nudge customers who haven&apos;t answered an estimate or paid an invoice. Each follow-up has a fresh link to their estimate or invoice. You can stop them on any one
          estimate or invoice.
        </p>

        <div className="fu-block">
          <label className="ds-check fu-toggle">
            <input type="checkbox" checked={Boolean(form.estimates_enabled)} onChange={(e) => set("estimates_enabled", e.target.checked)} />
            <span>
              <b>Estimates nobody answered</b>
              <small>Stops as soon as they approve or decline, and after the estimate&apos;s good-until date.</small>
            </span>
          </label>
          <div className="ds-form-grid fu-fields">
            <label className="ds-field">
              Days after it&apos;s sent
              <input inputMode="numeric" placeholder="3, 7" value={form.estimate_days} onChange={(e) => set("estimate_days", e.target.value)} disabled={!form.estimates_enabled} />
              <small>{describeDays(cleanDays(form.estimate_days), "it's sent")}</small>
            </label>
            <label className="ds-field">
              Send by
              <select value={form.estimate_channel} onChange={(e) => set("estimate_channel", e.target.value)}>
                {CHANNEL_OPTIONS}
              </select>
            </label>
          </div>
        </div>

        <div className="fu-block">
          <label className="ds-check fu-toggle">
            <input type="checkbox" checked={Boolean(form.invoices_enabled)} onChange={(e) => set("invoices_enabled", e.target.checked)} />
            <span>
              <b>Invoices past due</b>
              <small>Stops as soon as it&apos;s paid (card, cash or check) or voided.</small>
            </span>
          </label>
          <div className="ds-form-grid fu-fields">
            <label className="ds-field">
              Days after the due date
              <input inputMode="numeric" placeholder="1, 7, 14" value={form.invoice_days} onChange={(e) => set("invoice_days", e.target.value)} disabled={!form.invoices_enabled} />
              <small>{describeDays(cleanDays(form.invoice_days), "the due date")}</small>
            </label>
            <label className="ds-field">
              Send by
              <select value={form.invoice_channel} onChange={(e) => set("invoice_channel", e.target.value)}>
                {CHANNEL_OPTIONS}
              </select>
            </label>
          </div>
        </div>

        <div className="ds-form-grid fu-fields">
          <label className="ds-field">
            Send at
            <select value={form.send_hour} onChange={(e) => set("send_hour", Number(e.target.value))}>
              {Array.from({ length: 13 }, (_, i) => i + 7).map((h) => (
                <option key={h} value={h}>
                  {hourLabel(h)}
                </option>
              ))}
            </select>
            <small>Follow-ups go out once a day, never after 8 PM.</small>
          </label>
          <label className="ds-field">
            Time zone
            <select value={form.time_zone} onChange={(e) => set("time_zone", e.target.value)}>
              {ZONES.map(([z, label]) => (
                <option key={z} value={z}>
                  {label}
                </option>
              ))}
              {!ZONES.some(([z]) => z === form.time_zone) && <option value={form.time_zone}>{form.time_zone}</option>}
            </select>
          </label>
        </div>

        <p className="fu-consent">
          Texts only go to customers who agreed to texts from you, and never to anyone who replied STOP. Everyone else gets the email only. Customers without a portal
          login get a link to their estimate or invoice, never the member portal.
        </p>
        {(clean.estimates_enabled || clean.invoices_enabled) && waiting.length > 0 && (
          <p className="fu-waiting">
            {waiting.join(" and ")} {waitingEstimates + waitingInvoices === 1 ? "is" : "are"} already past a follow-up day. Each gets one follow-up at the next send time (
            {hourLabel(clean.send_hour)}). To skip one, open it and tap Stop follow-ups.
          </p>
        )}
        <div className="ds-form-actions st-savebar">
          <button className="ds-btn ds-btn-primary" disabled={saving} onClick={save}>
            {saving ? "Saving…" : "Save follow-ups"}
          </button>
        </div>
      </div>
    </section>
  );
}

const STATUS_WORDS: Record<string, string> = {
  sent: "Sent",
  not_used: "",
  "skipped:consent_required": "No text: they haven't agreed to texts",
  "skipped:opted_out": "No text: they replied STOP",
  "skipped:missing_phone": "No text: no phone on file",
  "skipped:messaging_not_active": "No text: texting isn't set up",
  "skipped:texting_paused": "No text: texting is paused",
  "skipped:no_email": "No email on file",
  "skipped:email_updates_off": "No email: they turned off email updates",
};
const describeSend = (row: any) => {
  const parts: string[] = [];
  if (row.email_status === "sent") parts.push("Email sent");
  else if (row.email_status && row.email_status !== "not_used") parts.push(STATUS_WORDS[row.email_status] || `Email ${String(row.email_status).replace(/^failed:/, "failed: ")}`);
  if (row.sms_status === "sent") parts.push("Text sent");
  else if (row.sms_status && row.sms_status !== "not_used") parts.push(STATUS_WORDS[row.sms_status] || `Text not sent (${String(row.sms_status).replace(/^skipped:/, "")})`);
  return parts.join(" · ") || "Sending…";
};

/**
 * On an estimate or invoice: what follow-ups went out, when the next one is,
 * and Stop / Restart follow-ups.
 */
export function FollowupPanel({
  kind,
  record,
  organizationId,
  showToast,
  onChanged,
}: {
  kind: "estimate" | "invoice";
  record: any;
  organizationId: string;
  showToast: (s: string) => void;
  onChanged?: () => void;
}) {
  const { settings, missing } = useFollowupSettings(organizationId);
  const [log, setLog] = useState<any[]>([]),
    [paused, setPaused] = useState(Boolean(record.followups_paused)),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!record.id) return;
    db.from("sales_followups")
      .select("*")
      .eq("record_id", record.id)
      .order("created_at", { ascending: true })
      .then(({ data }) => setLog(data || []));
  }, [record.id]);
  if (missing || !record.id || !("followup_count" in record)) return null;
  const today = localParts(new Date(), settings.time_zone).day;
  const state = followupState(kind, { ...record, followups_paused: paused }, settings, today);
  // Nothing to say on drafts, answered estimates or paid invoices with no history.
  if (!log.length && ["not_sent", "answered", "paid", "no_due_date"].includes(String(state.reason))) return null;
  const canToggle = state.active || state.reason === "paused";
  const toggle = async () => {
    setBusy(true);
    const { error } = await db.from(kind === "estimate" ? "estimates" : "invoices").update({ followups_paused: !paused }).eq("id", record.id);
    setBusy(false);
    if (error) return showToast(`Could not save: ${error.message}`);
    setPaused(!paused);
    showToast(paused ? "Follow-ups restarted." : `Follow-ups stopped for this ${kind}.`);
    onChanged?.();
  };
  return (
    <div className={`fu-panel ${state.active ? "is-active" : ""}`}>
      <div className="fu-panel-head">
        <b>Automatic follow-ups</b>
        {canToggle && (
          <button className="ds-btn ds-btn-sm" disabled={busy} onClick={toggle}>
            {paused ? "Restart follow-ups" : "Stop follow-ups"}
          </button>
        )}
      </div>
      <p>{followupSummary(kind, { ...state, done: Math.max(state.done, log.length) }, longDay)}</p>
      {log.length > 0 && (
        <ul className="fu-log">
          {log.map((row) => (
            <li key={row.id}>
              <span>{new Date(row.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
              {describeSend(row)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export { DEFAULT_FOLLOWUPS };
