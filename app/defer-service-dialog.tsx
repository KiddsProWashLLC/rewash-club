"use client";

import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import { formatCareDateTime } from "./local-date-time-input";
import { Icon } from "./theme/icons";
import { alertMember } from "./member-alert";
import { serviceMovedCopy } from "./member-change-copy";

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
      .select("id,quarter,service_year,title,scheduled_start,status")
      .eq("member_id", sourceVisit.member_id)
      .neq("id", sourceVisit.id)
      // Work can only move to a visit that hasn't happened yet.
      .not("status", "in", "(cancelled,completed)")
      .order("service_year")
      .order("quarter")
      .then(({ data, error }) => {
        if (!active) return;
        const rows = data || [];
        setTargets(rows);
        const year = Number(sourceVisit.service_year || 1);
        const next =
          rows.find((v) => Number(v.service_year || 1) > year || (Number(v.service_year || 1) === year && v.quarter > sourceVisit.quarter)) || rows[0];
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
    if (error) {
      setSaving(false);
      return showToast(`Service could not be moved: ${error.message}`);
    }
    const target = targets.find((v) => v.id === targetId);
    // defer_visit_service already posts the portal notification.
    const delivery = await alertMember({
      event: "service_changes",
      memberId: sourceVisit.member_id,
      change: serviceMovedCopy({
        serviceName: service.service_name,
        fromTitle: sourceVisit.title,
        toTitle: data?.target_title || target?.title || "next visit",
        toStart: target?.scheduled_start,
        reason: reason.trim(),
      }),
      portal: false,
    });
    setSaving(false);
    showToast(
      `${service.service_name} moved to ${data?.target_title || "the selected visit"}. ${delivery}`,
    );
    await onMoved(targetId);
    onClose();
  };
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Cancel moving service" onClick={onClose} />
      <section className="ds-modal ds-modal-wide" role="dialog" aria-modal="true" aria-labelledby="defer-title">
        <div className="ds-modal-head">
          <h2 id="defer-title">Move {service.service_name} to another visit</h2>
          <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>
        </div>
        <p>Use this when the work couldn&apos;t be done today. The member gets a text, an email and a {programName} portal notification with your reason.</p>
        <div className="ds-form-grid">
          <label className="ds-field wide">
            Move to
            <select disabled={loading || !targets.length} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
              {loading ? (
                <option>Loading visits…</option>
              ) : !targets.length ? (
                <option>No other visits available</option>
              ) : (
                targets.map((v) => (
                  <option value={v.id} key={v.id}>
                    {Number(v.service_year || 1) > 1 ? `Year ${v.service_year} · ` : ""}Visit {v.quarter} · {v.title}
                    {v.scheduled_start ? ` · ${formatCareDateTime(v.scheduled_start, { month: "short", day: "numeric" })}` : " · Not scheduled"}
                  </option>
                ))
              )}
            </select>
          </label>
          <label className="ds-field wide">
            Why couldn&apos;t it be done?
            <textarea rows={4} maxLength={500} placeholder="e.g. The gutter was blocked by the patio cover. We'll finish it on the next visit." value={reason} onChange={(e) => setReason(e.target.value)} />
            <small className="ds-help">{reason.length}/500</small>
          </label>
        </div>
        <div className="ds-quote">
          <b>The member will see</b>
          “We couldn&apos;t complete {service.service_name} during {sourceVisit.title}. Reason: {reason.trim() || "your explanation"}. It has been added to the selected visit.”
        </div>
        <div className="ds-form-actions">
          <button className="ds-btn ds-btn-ghost" onClick={onClose}>Keep on this visit</button>
          <button className="ds-btn ds-btn-primary" disabled={saving || !targetId || !reason.trim()} onClick={submit}>
            {saving ? "Moving…" : "Move and notify member"}
          </button>
        </div>
      </section>
    </div>
  );
}
