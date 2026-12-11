"use client";
import { useState } from "react";
import { supabase as db } from "./supabase";
import { humanize as statusLabel } from "./theme/ui";
import { TechnicianSelect } from "./technicians";
import { alertMember } from "./member-alert";
import { DontNotify, QUIET_DELIVERY } from "./dont-notify";
import { touchupChangeCopy } from "./member-change-copy";
import { careInputToIso, toCareInputValue } from "./local-date-time-input";
import { openReschedule } from "./reschedule";
import { touchupStatusError } from "./touchup-field";

export const TOUCH_STATUSES = [
  "received",
  "reviewing",
  "approved",
  "scheduled",
  "on_the_way",
  "in_progress",
  "completed",
  "declined",
  "paid_service_recommended",
];
// Statuses that come before a booked appointment: picking a date moves them to
// "scheduled", and clearing the date moves "scheduled" back to "approved".
const BEFORE_BOOKED = ["received", "reviewing", "approved"];
const MISSING_COLUMNS =
  "Touch-up scheduling needs its database update. Run supabase/migrations/20261212100000_touchup_scheduling.sql in Supabase, then try again.";

// Schedule (date, arrival window, technician), status, member update, paid
// recommendation and the monthly benefit override for one touch-up request.
export default function TouchupAdminCard({
  touchup,
  showToast,
  onSaved,
  organizationId,
}: {
  touchup: any;
  showToast: (message: string) => void;
  onSaved: () => void;
  /** @deprecated the dropdown now lists the company's technicians (Settings > Team) */
  technicians?: string[];
  organizationId?: string;
}) {
  const start = toCareInputValue(touchup.scheduled_start),
    end = toCareInputValue(touchup.scheduled_end);
  const [form, setForm] = useState({
      status: touchup.status as string,
      date: start.slice(0, 10),
      from: start.slice(11),
      to: end.slice(11),
      assigned_staff_name: touchup.assigned_staff_name || "",
      member_note: touchup.member_note || "",
      recommended_price:
        touchup.recommended_price == null
          ? ""
          : String(touchup.recommended_price),
      included: touchup.consumes_benefit !== false,
    }),
    [saving, setSaving] = useState(false),
    [quiet, setQuiet] = useState(false);
  const setDate = (date: string) =>
    setForm((f) => ({
      ...f,
      date,
      from: date && !f.from ? "09:00" : f.from,
      to: date && !f.to ? "11:00" : f.to,
      status: date
        ? BEFORE_BOOKED.includes(f.status)
          ? "scheduled"
          : f.status
        : f.status === "scheduled"
          ? "approved"
          : f.status,
    }));
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      form.status === "paid_service_recommended" &&
      (form.recommended_price === "" || Number(form.recommended_price) < 0)
    )
      return showToast("Add the price for the paid service recommendation.");
    if (form.date && !form.from)
      return showToast("Add the arrival time for the touch-up.");
    if (form.date && form.to && form.to <= form.from)
      return showToast("The arrival window has to end after it starts.");
    if (form.status === "scheduled" && !form.date && touchup.status !== "scheduled")
      return showToast("Pick a date to schedule this touch-up.");
    const scheduled_start = form.date ? careInputToIso(`${form.date}T${form.from}`) : null,
      scheduled_end = form.date && form.to ? careInputToIso(`${form.date}T${form.to}`) : null;
    setSaving(true);
    const now = new Date().toISOString(),
      statusChanged = form.status !== touchup.status,
      changes: Record<string, unknown> = {
        status: form.status,
        scheduled_start,
        scheduled_end,
        assigned_staff_name: form.assigned_staff_name.trim() || null,
        member_note: form.member_note.trim() || null,
        recommended_price:
          form.status === "paid_service_recommended"
            ? Number(form.recommended_price)
            : null,
        consumes_benefit: form.included,
        updated_at: now,
      };
    if (statusChanged)
      changes.completed_at = form.status === "completed" ? now : null;
    const { error } = await db
      .from("touchup_requests")
      .update(changes)
      .eq("id", touchup.id);
    if (error) {
      setSaving(false);
      return showToast(
        error.code === "23505"
          ? "This member already has an included touch-up this month."
          : /scheduled_(start|end)/.test(error.message)
            ? MISSING_COLUMNS
            : touchupStatusError(error, form.status),
      );
    }
    const change = touchupChangeCopy(touchup, { ...touchup, ...changes });
    const delivery = change && quiet
      ? QUIET_DELIVERY
      : change
      ? await alertMember({
          event: "touchup_updates",
          memberId: touchup.member_id,
          change,
          portal: { kind: "touchup", target_type: "touchup", target_id: touchup.id },
        })
      : "";
    setSaving(false);
    showToast(`${scheduled_start && !touchup.scheduled_start ? "Touch-up scheduled." : "Touch-up saved."} ${delivery}`.trim());
    onSaved();
  };
  return (
    <form onSubmit={save} className="ds-touch-form">
      <div className="ds-form-grid">
        {!["completed", "declined"].includes(touchup.status) && (
          <div className="wide rs-detail-actions" style={{ margin: 0 }}>
            <button type="button" className="ds-btn ds-btn-sm" onClick={() => openReschedule({ kind: "touchup", id: touchup.id })}>
              {touchup.scheduled_start ? "Reschedule with calendar view" : "Pick a day with calendar view"}
            </button>
          </div>
        )}
        <label className="ds-field wide">
          Schedule date
          <input
            type="date"
            value={form.date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label className="ds-field">
          Arrive from (ET)
          <input
            type="time"
            step={900}
            disabled={!form.date}
            value={form.from}
            onChange={(e) => setForm({ ...form, from: e.target.value })}
          />
        </label>
        <label className="ds-field">
          Arrive by (ET)
          <input
            type="time"
            step={900}
            disabled={!form.date}
            value={form.to}
            onChange={(e) => setForm({ ...form, to: e.target.value })}
          />
        </label>
        <label className="ds-field">
          Technician
          <TechnicianSelect
            organizationId={organizationId || touchup.members?.organization_id}
            value={form.assigned_staff_name}
            onChange={(name) => setForm({ ...form, assigned_staff_name: name })}
          />
        </label>
        {touchup.technician_note && (
          <p className="ds-note wide">
            <b>Technician note:</b> {touchup.technician_note}
          </p>
        )}
        <label className="ds-field">
          Status
          <select
            value={form.status}
            onChange={(e) => setForm({ ...form, status: e.target.value })}
          >
            {TOUCH_STATUSES.map((status) => (
              <option key={status} value={status}>
                {statusLabel(status)}
              </option>
            ))}
          </select>
        </label>
        <label className="ds-field wide">
          Update for the member
          <textarea
            rows={2}
            value={form.member_note}
            placeholder="Shown in the member's portal"
            onChange={(e) => setForm({ ...form, member_note: e.target.value })}
          />
        </label>
        {form.status === "paid_service_recommended" && (
          <label className="ds-field wide">
            Recommended price ($)
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.recommended_price}
              onChange={(e) =>
                setForm({ ...form, recommended_price: e.target.value })
              }
            />
          </label>
        )}
      </div>
      <label className="ds-check" title="Untick to waive it, so the member can still request their included touch-up this month.">
        <input
          type="checkbox"
          checked={form.included}
          onChange={(e) => setForm({ ...form, included: e.target.checked })}
        />
        Counts as this month&apos;s included touch-up
      </label>
      <DontNotify checked={quiet} onChange={setQuiet} who={touchup.members?.first_name || "the member"} />
      <div className="ds-form-actions">
        <button className="ds-btn ds-btn-primary ds-btn-sm" disabled={saving}>
          {saving
            ? "Saving…"
            : form.date && !touchup.scheduled_start
              ? quiet ? "Schedule" : "Schedule and notify"
              : quiet ? "Save" : "Save and notify"}
        </button>
      </div>
    </form>
  );
}
