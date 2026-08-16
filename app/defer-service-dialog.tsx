"use client";

import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import { formatCareDateTime } from "./local-date-time-input";
import "./defer-service-dialog.css";

export default function DeferServiceDialog({
  service,
  sourceVisit,
  programName,
  onClose,
  onMoved,
  showToast,
}: {
  service: any;
  sourceVisit: any;
  programName: string;
  onClose: () => void;
  onMoved: (targetVisitId: string) => void | Promise<void>;
  showToast: (message: string) => void;
}) {
  const [targets, setTargets] = useState<any[]>([]),
    [targetId, setTargetId] = useState(""),
    [reason, setReason] = useState(""),
    [loading, setLoading] = useState(true),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    db.from("visits")
      .select("id,quarter,title,scheduled_start,status")
      .eq("member_id", sourceVisit.member_id)
      .neq("id", sourceVisit.id)
      .neq("status", "cancelled")
      .order("quarter")
      .then(({ data, error }) => {
        if (!active) return;
        const rows = data || [];
        setTargets(rows);
        const next =
          rows.find((v) => v.quarter > sourceVisit.quarter) || rows[0];
        setTargetId(next?.id || "");
        setLoading(false);
        if (error) showToast("Other visits could not be loaded.");
      });
    return () => {
      active = false;
    };
  }, [sourceVisit.id, sourceVisit.member_id, sourceVisit.quarter, showToast]);
  const submit = async () => {
    if (!targetId || !reason.trim()) return;
    setSaving(true);
    const { data, error } = await db.rpc("defer_visit_service", {
      p_service_id: service.id,
      p_target_visit_id: targetId,
      p_reason: reason.trim(),
    });
    setSaving(false);
    if (error) return showToast(`Service could not be moved: ${error.message}`);
    showToast(
      `${service.service_name} moved to ${data?.target_title || "the selected visit"}. The destination checklist is now open.`,
    );
    await onMoved(targetId);
    onClose();
  };
  return (
    <div className="defer-layer">
      <button
        className="defer-backdrop"
        aria-label="Cancel moving service"
        onClick={onClose}
      />
      <section role="dialog" aria-modal="true" aria-labelledby="defer-title">
        <header>
          <div>
            <p>DEFER UNFINISHED WORK</p>
            <h2 id="defer-title">Move {service.service_name}</h2>
          </div>
          <button onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <p className="defer-explainer">
          Use this when work could not be completed today. The service moves to
          another visit and the customer receives a {programName} portal
          notification with your reason.
        </p>
        <label>
          Move to visit
          <select
            disabled={loading || !targets.length}
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
          >
            {loading ? (
              <option>Loading visits…</option>
            ) : !targets.length ? (
              <option>No other visits available</option>
            ) : (
              targets.map((v) => (
                <option value={v.id} key={v.id}>
                  Q{v.quarter} · {v.title}
                  {v.scheduled_start
                    ? ` · ${formatCareDateTime(v.scheduled_start, { month: "short", day: "numeric" })}`
                    : " · Not scheduled"}
                </option>
              ))
            )}
          </select>
        </label>
        <label>
          What prevented completion?
          <textarea
            rows={4}
            maxLength={500}
            placeholder="Example: Gutter access was blocked by the patio enclosure. We will complete it during the next visit."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <small>{reason.length}/500</small>
        </label>
        <div className="defer-preview">
          <b>Member will see</b>
          <span>
            “We could not complete {service.service_name} during{" "}
            {sourceVisit.title}. Reason: {reason.trim() || "your explanation"}.
            It has been added to the selected visit.”
          </span>
        </div>
        <footer>
          <button onClick={onClose}>Keep on this visit</button>
          <button
            className="defer-primary"
            disabled={saving || !targetId || !reason.trim()}
            onClick={submit}
          >
            {saving ? "Moving…" : "Move service & notify member"}
          </button>
        </footer>
      </section>
    </div>
  );
}
