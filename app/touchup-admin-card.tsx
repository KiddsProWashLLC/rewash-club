"use client";
import { useState } from "react";
import { supabase as db } from "./supabase";
import { humanize as statusLabel } from "./theme/ui";
import { alertMember } from "./member-alert";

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
const label = (status: string) => status.replaceAll("_", " ");
const money = (value: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    value,
  );

// Status, assignment, member update, paid recommendation and the monthly
// benefit override for one touch-up request.
export default function TouchupAdminCard({
  touchup,
  showToast,
  onSaved,
}: {
  touchup: any;
  showToast: (message: string) => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
      status: touchup.status as string,
      assigned_staff_name: touchup.assigned_staff_name || "",
      member_note: touchup.member_note || "",
      recommended_price:
        touchup.recommended_price == null
          ? ""
          : String(touchup.recommended_price),
      included: touchup.consumes_benefit !== false,
    }),
    [saving, setSaving] = useState(false);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      form.status === "paid_service_recommended" &&
      (form.recommended_price === "" || Number(form.recommended_price) < 0)
    )
      return showToast("Add the price for the paid service recommendation.");
    setSaving(true);
    const now = new Date().toISOString(),
      statusChanged = form.status !== touchup.status,
      noteChanged = form.member_note.trim() !== (touchup.member_note || ""),
      changes: Record<string, unknown> = {
        status: form.status,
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
          : `Touch-up could not be updated: ${error.message}`,
      );
    }
    let delivery = "";
    if (statusChanged || noteChanged) {
      const body =
        form.status === "paid_service_recommended"
          ? `${touchup.issue_type}: we recommend a paid service for ${money(Number(form.recommended_price))}.`
          : `${touchup.issue_type} is now ${label(form.status)}.`;
      delivery = await alertMember({
        event: "touchup_updates",
        memberId: touchup.member_id,
        change: {
          title: statusChanged
            ? `Touch-up ${label(form.status)}`
            : "Touch-up update from your team",
          body: form.member_note.trim()
            ? `${body} ${form.member_note.trim()}`
            : body,
        },
        portal: { kind: "touchup", target_type: "touchup", target_id: touchup.id },
      });
    }
    setSaving(false);
    showToast(`Touch-up saved. ${delivery}`.trim());
    onSaved();
  };
  return (
    <form onSubmit={save} className="ds-touch-form">
      <div className="ds-form-grid">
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
        <label className="ds-field">
          Assigned to
          <input
            value={form.assigned_staff_name}
            placeholder="Technician name"
            onChange={(e) =>
              setForm({ ...form, assigned_staff_name: e.target.value })
            }
          />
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
      <div className="ds-form-actions">
        <button className="ds-btn ds-btn-primary ds-btn-sm" disabled={saving}>
          {saving ? "Saving…" : "Save and notify"}
        </button>
      </div>
    </form>
  );
}
