"use client";
// Run a scheduled touch-up like any job: On my way, Start work, Complete (or
// Finish in one tap when the earlier steps were skipped), Directions, Call,
// and Undo. Used on Today and in the Schedule details drawer. Every forward
// step texts and emails the member; skipped steps and undo send nothing.
import { useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { alertMember } from "./member-alert";
import { touchupChangeCopy } from "./member-change-copy";

export const TOUCHUP_STATUS_SQL = "supabase/migrations/20261227100000_touchup_field_statuses.sql";
const CLOSED = ["completed", "declined", "cancelled", "paid_service_recommended"];
const label = (status: string) => status.replaceAll("_", " ").replace(/\b\w/g, (x) => x.toUpperCase());

// The step before the current one, for Undo.
export const previousTouchupStatus = (status: string) =>
  status === "completed" ? "in_progress" : status === "in_progress" ? "on_the_way" : "scheduled";

// A friendly message for a failed touch-up status save. The database's old
// status check didn't allow on_the_way / in_progress until the SQL above runs.
export function touchupStatusError(error: { code?: string; message?: string } | null, status: string) {
  if (!error) return "";
  if (error.code === "23514" && /status/i.test(error.message || ""))
    return `The database doesn't allow "${label(status)}" for touch-ups yet. Run ${TOUCHUP_STATUS_SQL} in the Supabase SQL editor, then try again.`;
  return `Touch-up could not be updated: ${error.message || "unknown error"}`;
}

export async function setTouchupStatus(
  touchup: any,
  status: string,
  options: { notify?: boolean } = {},
): Promise<{ ok: boolean; message: string; changes?: Record<string, unknown> }> {
  const now = new Date().toISOString(),
    changes: Record<string, unknown> = {
      status,
      updated_at: now,
      completed_at: status === "completed" ? now : null,
    };
  const { error } = await db.from("touchup_requests").update(changes).eq("id", touchup.id);
  if (error) return { ok: false, message: touchupStatusError(error, status) };
  if (options.notify === false)
    return { ok: true, message: `Touch-up moved back to ${label(status)}. No new customer alert was sent.`, changes };
  const change = touchupChangeCopy(touchup, { ...touchup, ...changes });
  const delivery = change
    ? await alertMember({
        event: "touchup_updates",
        memberId: touchup.member_id,
        change,
        portal: { kind: "touchup", target_type: "touchup", target_id: touchup.id },
      })
    : "";
  return { ok: true, message: `${label(status)} saved. ${delivery}`.trim(), changes };
}

const addressOf = (t: any) =>
  [t.properties?.address_line1, t.properties?.city, t.properties?.state].filter(Boolean).join(", ");

export function TouchupFieldActions({
  touchup,
  showToast,
  onChanged,
  extra,
}: {
  touchup: any;
  showToast: (message: string) => void;
  onChanged: (changes: Record<string, unknown>) => void;
  extra?: React.ReactNode;
}) {
  const [working, setWorking] = useState(false),
    [confirm, setConfirm] = useState<"finish" | "undo" | null>(null);
  const status = touchup.status as string,
    closed = CLOSED.includes(status),
    skipping = !closed && status !== "in_progress",
    first = (touchup.members?.first_name || "").trim() || "The member",
    address = addressOf(touchup);
  const run = async (next: string, notify = true) => {
    setConfirm(null);
    setWorking(true);
    const result = await setTouchupStatus(touchup, next, { notify });
    setWorking(false);
    showToast(result.message);
    if (result.ok && result.changes) onChanged(result.changes);
  };
  return (
    <>
      <div className="ds-job-actions">
        {!closed && !["on_the_way", "in_progress"].includes(status) && (
          <button className="ds-btn ds-btn-primary" disabled={working} onClick={() => void run("on_the_way")}>
            On my way
          </button>
        )}
        {status === "on_the_way" && (
          <button className="ds-btn ds-btn-primary" disabled={working} onClick={() => void run("in_progress")}>
            Start work
          </button>
        )}
        {status === "in_progress" && (
          <button className="ds-btn ds-btn-primary ds-btn-ok" disabled={working} onClick={() => void run("completed")}>
            <Icon name="check" size={16} /> Complete touch-up
          </button>
        )}
        {skipping && (
          <button className="ds-btn ds-btn-finish" disabled={working} onClick={() => setConfirm("finish")}>
            <Icon name="check" size={16} /> Finish touch-up
          </button>
        )}
        {address && (
          <a
            className="ds-btn"
            href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`}
            target="_blank"
            rel="noreferrer"
          >
            Directions
          </a>
        )}
        {touchup.members?.phone && (
          <a className="ds-btn" href={`tel:${touchup.members.phone}`}>
            Call member
          </a>
        )}
        {extra}
        {["on_the_way", "in_progress", "completed"].includes(status) && (
          <button className="ds-btn ds-btn-ghost" disabled={working} onClick={() => setConfirm("undo")}>
            Undo last status
          </button>
        )}
      </div>
      {confirm && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Cancel" onClick={() => setConfirm(null)} />
          <section className="ds-modal" role="dialog" aria-modal="true" aria-labelledby="touchup-confirm-title">
            {confirm === "finish" ? (
              <>
                <h2 id="touchup-confirm-title">Finish this touch-up now?</h2>
                <p>
                  This skips On my way and Start work. {first} only gets the &ldquo;touch-up complete&rdquo; alert, with
                  no late &ldquo;on the way&rdquo; text.
                </p>
              </>
            ) : (
              <>
                <h2 id="touchup-confirm-title">Move back to {label(previousTouchupStatus(status))}?</h2>
                <p>This corrects the touch-up and the member portal. Texts and emails already sent can&apos;t be recalled, and no new alert goes out.</p>
              </>
            )}
            <div className="ds-form-actions">
              <button className="ds-btn" onClick={() => setConfirm(null)}>
                {confirm === "finish" ? "Back" : "Keep current status"}
              </button>
              <button
                className="ds-btn ds-btn-primary"
                disabled={working}
                onClick={() =>
                  confirm === "finish" ? void run("completed") : void run(previousTouchupStatus(status), false)
                }
              >
                {confirm === "finish" ? "Finish touch-up" : "Yes, move it back"}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
