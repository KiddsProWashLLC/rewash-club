"use client";
import { companyTimeZone } from "./company-time.mjs";
// Member page card: requests a member sent from the portal (change a visit
// date, skip a visit, pause or cancel the plan). They also ring the bell
// (event member_plan_request). Staff make the actual change as usual
// (Schedule, plan status), then mark the request done or say why not; the
// member gets that answer in the portal and by text/email.
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import { alertMember } from "./member-alert";
import { Card } from "./theme/ui";
import { Icon } from "./theme/icons";

type Req = {
  id: string;
  kind: "reschedule" | "skip" | "pause" | "cancel";
  status: string;
  visit_id: string | null;
  pause_months: number | null;
  reason: string | null;
  note: string | null;
  preferred_dates: string | null;
  staff_note: string | null;
  created_at: string;
  resolved_at: string | null;
};

const LABEL: Record<Req["kind"], string> = {
  reschedule: "Change a visit date",
  skip: "Skip a visit",
  pause: "Pause plan",
  cancel: "Cancel plan",
};
const day = (d: string) => new Date(d).toLocaleDateString("en-US", { timeZone: companyTimeZone(), month: "short", day: "numeric" });

export default function PlanRequestsAdmin({
  memberId,
  visits,
  showToast,
}: {
  memberId: string;
  visits: { id: string; title?: string; scheduled_start?: string | null }[];
  showToast: (s: string) => void;
}) {
  const [rows, setRows] = useState<Req[] | null>(null),
    [answering, setAnswering] = useState<{ id: string; status: "done" | "declined" } | null>(null),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [showAll, setShowAll] = useState(false);
  const load = () =>
    db
      .from("member_plan_requests")
      .select("*")
      .eq("member_id", memberId)
      .order("created_at", { ascending: false })
      .limit(20)
      .then(({ data, error }) => setRows(error ? null : ((data as Req[]) || [])));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);
  if (!rows || !rows.length) return null;
  const open = rows.filter((r) => r.status === "open");
  const shown = showAll ? rows : open.length ? open : rows.slice(0, 2);

  const answer = async (r: Req, status: "done" | "declined") => {
    setBusy(true);
    const { error } = await db
      .from("member_plan_requests")
      .update({ status, staff_note: note.trim() || null, resolved_at: new Date().toISOString() })
      .eq("id", r.id);
    setBusy(false);
    if (error) return showToast(`Couldn't save: ${error.message}`);
    const title =
      status === "done"
        ? `Your request is done: ${LABEL[r.kind].toLowerCase()}`
        : `About your request to ${LABEL[r.kind].toLowerCase()}`;
    const body = note.trim() || (status === "done" ? "We've taken care of it." : "We weren't able to do this one. We'll be in touch.");
    const delivery = await alertMember({
      memberId,
      event: r.kind === "pause" || r.kind === "cancel" ? "plan_changes" : "visit_changes",
      change: { title, body },
      portal: { kind: "plan", target_type: "plan_request", target_id: r.id },
    });
    setAnswering(null);
    setNote("");
    showToast(`Marked ${status === "done" ? "done" : "not done"}. ${delivery}`);
    void load();
  };

  return (
    <Card
      title="Requests from the portal"
      meta={open.length ? <span className="ds-pill ds-pill-warn">{open.length} open</span> : <span className="ds-pill ds-pill-ok">All answered</span>}
    >
      <div className="ds-list">
        {shown.map((r) => {
          const v = visits.find((x) => x.id === r.visit_id);
          const details = [
            v ? `${v.title || "Visit"}${v.scheduled_start ? ` on ${day(v.scheduled_start)}` : ""}` : "",
            r.kind === "pause" && r.pause_months ? `${r.pause_months} month${r.pause_months === 1 ? "" : "s"}` : "",
            r.preferred_dates ? `Prefers: ${r.preferred_dates}` : "",
            r.reason ? `Reason: ${r.reason}` : "",
          ].filter(Boolean);
          return (
            <div className="ds-item mp-admin-req" key={r.id} style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
              <span className="ds-icon-tile"><Icon name={r.kind === "cancel" ? "alert" : r.kind === "pause" ? "today" : "calendar"} size={18} /></span>
              <span className="ds-item-body" style={{ flex: "1 1 220px" }}>
                <b>{LABEL[r.kind]} · {day(r.created_at)}</b>
                {details.map((d) => <small key={d}>{d}</small>)}
                {r.note && <small>“{r.note}”</small>}
                {r.status !== "open" && <small>{r.status === "done" ? "Done" : "Not done"}{r.resolved_at ? ` ${day(r.resolved_at)}` : ""}{r.staff_note ? ` · ${r.staff_note}` : ""}</small>}
              </span>
              {r.status === "open" && answering?.id !== r.id && (
                <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button type="button" className="ds-btn ds-btn-sm" onClick={() => { setNote(""); setAnswering({ id: r.id, status: "declined" }); }}>Can&apos;t do it</button>
                  <button type="button" className="ds-btn ds-btn-sm ds-btn-primary" onClick={() => { setNote(""); setAnswering({ id: r.id, status: "done" }); }}>
                    <Icon name="check" size={14} /> Mark done
                  </button>
                </span>
              )}
              {answering?.id === r.id && (
                <div style={{ flex: "1 1 100%", display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
                  <label className="ds-field">
                    {answering.status === "done" ? "Note for the member (optional)" : "Tell the member why (optional)"}
                    <input
                      value={note}
                      placeholder={answering.status === "done" ? "e.g. Moved to Tue Dec 16, 9 AM" : "e.g. That week is full; we'll call you"}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                  <div className="ds-form-actions">
                    <button type="button" className="ds-btn ds-btn-ghost" onClick={() => setAnswering(null)}>Cancel</button>
                    <button type="button" className="ds-btn ds-btn-primary" disabled={busy} onClick={() => void answer(r, answering.status)}>
                      {busy ? "Saving…" : answering.status === "done" ? "Mark done and tell member" : "Send to member"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {rows.length > shown.length && (
        <div className="ds-card-body" style={{ paddingTop: 0 }}>
          <button type="button" className="ds-link" onClick={() => setShowAll(true)}>Show all {rows.length} requests</button>
        </div>
      )}
    </Card>
  );
}
