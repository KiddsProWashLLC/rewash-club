"use client";
import { companyTimeZone } from "./company-time.mjs";
// Staff create and book a touch-up straight from a member's account (not only
// schedule one the member asked for). It lands on the Schedule calendar like
// any dated touch-up, and the member gets a text and email.
import { useState } from "react";
import { supabase as db } from "./supabase";
import { TechnicianSelect } from "./technicians";
import { alertMember } from "./member-alert";
import { touchupChangeCopy } from "./member-change-copy";
import { careInputToIso } from "./local-date-time-input";

export const TOUCHUP_ISSUES = ["Green algae", "Spider webs", "Dirty siding", "Window issue", "Gutter issue", "Patio / porch", "Other"];

// Today's date in Eastern time, as yyyy-mm-dd for a date input.
const todayEt = () => new Date().toLocaleDateString("en-CA", { timeZone: companyTimeZone() });

export function newTouchupRow(input: {
  memberId: string;
  propertyId: string;
  issueType: string;
  description: string;
  date: string;
  from: string;
  to: string;
  technician: string;
  memberNote: string;
  included: boolean;
}) {
  return {
    member_id: input.memberId,
    property_id: input.propertyId,
    issue_type: input.issueType,
    description: input.description.trim() || null,
    status: "scheduled",
    scheduled_start: careInputToIso(`${input.date}T${input.from}`),
    scheduled_end: input.to ? careInputToIso(`${input.date}T${input.to}`) : null,
    assigned_staff_name: input.technician.trim() || null,
    member_note: input.memberNote.trim() || null,
    consumes_benefit: input.included,
    preferred_day: "Either",
    preferred_time: "Anytime",
  };
}

export default function NewTouchupForm({
  member,
  property,
  organizationId,
  showToast,
  onDone,
}: {
  member: { id: string };
  property?: { id: string } | null;
  organizationId: string;
  showToast: (message: string) => void;
  onDone: (saved: boolean) => void;
}) {
  const [form, setForm] = useState({
      issueType: TOUCHUP_ISSUES[0],
      description: "",
      date: "",
      from: "09:00",
      to: "11:00",
      technician: "",
      memberNote: "",
      included: true,
    }),
    [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!property?.id) return showToast("Add a property for this member before scheduling a touch-up.");
    if (!form.date) return showToast("Pick a date for the touch-up.");
    if (!form.from) return showToast("Add the arrival time for the touch-up.");
    if (form.to && form.to <= form.from) return showToast("The arrival window has to end after it starts.");
    setSaving(true);
    const row = newTouchupRow({ ...form, memberId: member.id, propertyId: property.id });
    const { data, error } = await db.from("touchup_requests").insert(row).select("*").single();
    if (error || !data) {
      setSaving(false);
      return showToast(
        error?.code === "23505"
          ? "This member already used this month's included touch-up. Untick \"Counts as this month's included touch-up\" to book it anyway."
          : `Touch-up could not be scheduled: ${error?.message || "no row returned"}`,
      );
    }
    const change = touchupChangeCopy({ issue_type: row.issue_type, status: "approved" }, data);
    const delivery = change
      ? await alertMember({
          event: "touchup_updates",
          memberId: member.id,
          change,
          portal: { kind: "touchup", target_type: "touchup", target_id: data.id },
        })
      : "";
    setSaving(false);
    showToast(`Touch-up scheduled and added to your Schedule. ${delivery}`.trim());
    onDone(true);
  };
  return (
    <form onSubmit={save} className="ds-card-body ds-touch-form">
      <div className="ds-form-grid">
        <label className="ds-field">
          What needs attention?
          <select value={form.issueType} onChange={(e) => set({ issueType: e.target.value })}>
            {TOUCHUP_ISSUES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label className="ds-field">
          Date
          <input type="date" required min={todayEt()} value={form.date} onChange={(e) => set({ date: e.target.value })} />
        </label>
        <label className="ds-field">
          Arrive from (ET)
          <input type="time" required step={900} value={form.from} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="ds-field">
          Arrive by (ET)
          <input type="time" step={900} value={form.to} onChange={(e) => set({ to: e.target.value })} />
        </label>
        <div className="ds-field">
          <label htmlFor={`new-touchup-tech-${member.id}`}>Technician</label>
          <TechnicianSelect id={`new-touchup-tech-${member.id}`} organizationId={organizationId} value={form.technician} onChange={(name) => set({ technician: name })} />
        </div>
        <label className="ds-field wide">
          What needs doing (the member sees this in their portal)
          <textarea rows={2} placeholder="e.g. Green spots on the north side of the deck" value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </label>
        <label className="ds-field wide">
          Note for the member (optional)
          <textarea rows={2} placeholder="Included in their text and email" value={form.memberNote} onChange={(e) => set({ memberNote: e.target.value })} />
        </label>
      </div>
      <label className="ds-check" title="Untick if this touch-up shouldn't use the member's included touch-up for this month.">
        <input type="checkbox" checked={form.included} onChange={(e) => set({ included: e.target.checked })} />
        Counts as this month&apos;s included touch-up
      </label>
      <div className="ds-form-actions">
        <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => onDone(false)}>
          Cancel
        </button>
        <button className="ds-btn ds-btn-primary ds-btn-sm" disabled={saving}>
          {saving ? "Scheduling…" : "Schedule and notify"}
        </button>
      </div>
    </form>
  );
}
