"use client";
import { zoneLabel } from "./company-time.mjs";
// One Reschedule panel for visits, touch-ups and one-time jobs, reachable from any admin
// screen. A screen calls openReschedule({ kind, id }); the RescheduleHost
// mounted once in the admin shell loads the item and shows the panel. After a
// save, every screen listening with useScheduleChanged reloads.
import "./reschedule.css";
import DrawerBack from "./drawer-back";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { StatusPill } from "./theme/ui";
import { alertMember } from "./member-alert";
import { DontNotify, QUIET_DELIVERY } from "./dont-notify";
import { touchupChangeCopy, visitChangeCopy } from "./member-change-copy";
import { formatCareDateTime } from "./local-date-time-input";
import { TechnicianSelect } from "./technicians";
import {
  addDays,
  dayKeyOf,
  dayLabel,
  isMissed,
  jobs,
  moveToDay,
  quickPicks,
  statusAfterMove,
  timeOf,
  weekdayOf,
  zonedIso,
} from "./schedule-helpers";

export type ScheduleKind = "visit" | "touchup" | "job";
const TABLE: Record<ScheduleKind, string> = { visit: "visits", touchup: "touchup_requests", job: "jobs" };
const NOUN: Record<ScheduleKind, string> = { visit: "visit", touchup: "touch-up", job: "job" };
// request: a technician's "Can't make it" request being approved from
// Schedule > Needs attention. The panel starts on their suggested day.
export type TechRequest = { id: string; suggested_day: string | null; reason: string | null; technician_name: string | null };
export type ScheduleTarget = { kind: ScheduleKind; id: string; request?: TechRequest };

const OPEN_EVENT = "rewash:reschedule",
  CHANGED_EVENT = "rewash:schedule-changed",
  TOUCHUP_COLUMNS_MISSING =
    "Touch-up scheduling needs its database update. Run supabase/migrations/20261212100000_touchup_scheduling.sql in Supabase, then try again.";

export function openReschedule(target: ScheduleTarget) {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: target }));
}
export function announceScheduleChange() {
  window.dispatchEvent(new CustomEvent(CHANGED_EVENT));
}
export function useScheduleChanged(callback: () => void) {
  useEffect(() => {
    const listener = () => callback();
    window.addEventListener(CHANGED_EVENT, listener);
    return () => window.removeEventListener(CHANGED_EVENT, listener);
  });
}

const personName = (row: any) =>
  `${row?.members?.first_name || ""} ${row?.members?.last_name || ""}`.trim() || "Member";
const itemTitle = (kind: ScheduleKind, row: any) =>
  kind === "visit" ? row.title || `Visit ${row.quarter || ""}`.trim() : kind === "job" ? row.title || "One-time job" : row.issue_type || "Touch-up";
const techOf = (kind: ScheduleKind, row: any) =>
  (kind === "touchup" ? row.assigned_staff_name : row.technician_name) || "";

export type DateChange = {
  scheduled_start: string | null;
  scheduled_end: string | null;
  technician?: string;
};

// Saves a new date (or no date) for one visit or touch-up, and tells the
// member by portal, text and email when notify is on. Returns the toast text.
export async function saveScheduleChange(kind: ScheduleKind, row: any, next: DateChange, notify = true) {
  const dateChanged = (row.scheduled_start || null) !== next.scheduled_start || (row.scheduled_end || null) !== next.scheduled_end;
  const technician = next.technician === undefined ? techOf(kind, row) : next.technician.trim();
  let status = row.status;
  if (kind === "visit") status = next.scheduled_start ? (dateChanged ? statusAfterMove("visit", row.status) : row.status === "unscheduled" ? "scheduled" : row.status) : "unscheduled";
  // A job keeps "On the way" when only its technician changed.
  else if (kind === "job") status = next.scheduled_start ? (row.status === "unscheduled" || (dateChanged && ["scheduled", "on_the_way"].includes(row.status)) ? "scheduled" : row.status) : row.status === "scheduled" ? "unscheduled" : row.status;
  else if (dateChanged) status = next.scheduled_start ? statusAfterMove("touchup", row.status) : row.status === "scheduled" ? "approved" : row.status;
  const now = new Date().toISOString(),
    changes: Record<string, unknown> =
      kind !== "touchup"
        ? { scheduled_start: next.scheduled_start, scheduled_end: next.scheduled_end, status, technician_name: technician || null, updated_at: now }
        : { scheduled_start: next.scheduled_start, scheduled_end: next.scheduled_end, status, assigned_staff_name: technician || null, updated_at: now };
  const { error } = await db.from(TABLE[kind]).update(changes).eq("id", row.id);
  if (error)
    return {
      ok: false,
      message: /scheduled_(start|end)/.test(error.message) && kind === "touchup" ? TOUCHUP_COLUMNS_MISSING : `It could not be saved: ${error.message}`,
    };
  const after = { ...row, ...changes },
    change = kind === "touchup" ? touchupChangeCopy(row, after) : visitChangeCopy(row, after),
    delivery =
      change && notify
        ? await alertMember({
            event: kind === "touchup" ? "touchup_updates" : "visit_changes",
            memberId: row.member_id,
            change,
            // One-time customers don't use the member portal: text and email only.
            portal: kind === "job" ? false : { kind: kind === "visit" ? "visit" : "touchup", target_type: kind, target_id: row.id },
          })
        : change
          ? QUIET_DELIVERY
          : "";
  const lead = !next.scheduled_start
    ? "Taken off the calendar."
    : dateChanged
      ? `Moved to ${formatCareDateTime(next.scheduled_start, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ${zoneLabel()}.`
      : "Saved.";
  return { ok: true, message: `${lead} ${delivery}`.trim(), delivery };
}

// Jobs already booked per day for the next few weeks, so a new day can be
// picked with an eye on how busy it is.
export type BookedJob = { id: string; kind: ScheduleKind; start: string; name: string; title: string; tech: string };
export function useBookedDays(organizationId: string, from: string, days = 42, refresh = 0) {
  const [booked, setBooked] = useState<BookedJob[]>([]);
  useEffect(() => {
    let live = true;
    const start = zonedIso(from, "00:00"),
      end = zonedIso(addDays(from, days), "00:00");
    void Promise.all([
      db
        .from("visits")
        .select("id,title,scheduled_start,status,technician_name,members!inner(first_name,last_name,organization_id)")
        .eq("members.organization_id", organizationId)
        .gte("scheduled_start", start)
        .lt("scheduled_start", end)
        .neq("status", "cancelled"),
      db
        .from("touchup_requests")
        .select("id,issue_type,scheduled_start,status,assigned_staff_name,members!inner(first_name,last_name,organization_id)")
        .eq("members.organization_id", organizationId)
        .gte("scheduled_start", start)
        .lt("scheduled_start", end),
      db
        .from("jobs")
        .select("id,title,scheduled_start,status,technician_name,members!inner(first_name,last_name)")
        .eq("organization_id", organizationId)
        .gte("scheduled_start", start)
        .lt("scheduled_start", end)
        .neq("status", "cancelled"),
    ]).then(([v, t, j]) => {
      if (!live) return;
      setBooked([
        ...(v.data || []).map((row: any) => ({ id: row.id, kind: "visit" as const, start: row.scheduled_start, name: personName(row), title: itemTitle("visit", row), tech: row.technician_name || "" })),
        ...(t.error ? [] : t.data || [])
          .filter((row: any) => !["declined", "completed", "cancelled"].includes(row.status))
          .map((row: any) => ({ id: row.id, kind: "touchup" as const, start: row.scheduled_start, name: personName(row), title: itemTitle("touchup", row), tech: row.assigned_staff_name || "" })),
        // Jobs need the one-time jobs SQL; before it runs this list is just empty.
        ...(j.error ? [] : j.data || []).map((row: any) => ({ id: row.id, kind: "job" as const, start: row.scheduled_start, name: personName(row), title: itemTitle("job", row), tech: row.technician_name || "" })),
      ]);
    });
    return () => {
      live = false;
    };
  }, [organizationId, from, days, refresh]);
  return booked;
}
const countByDay = (booked: BookedJob[], skip: string[] = []) =>
  booked.reduce<Record<string, number>>((map, job) => {
    if (!job.start || skip.includes(job.id)) return map;
    const day = dayKeyOf(job.start);
    map[day] = (map[day] || 0) + 1;
    return map;
  }, {});

// The day chooser shared by the Reschedule panel and the rain-day mover:
// suggested days, a two-week strip with job counts, any date, and the list of
// what is already booked on the chosen day.
function DayChooser({ day, setDay, today, current, booked, skip = [] }: { day: string; setDay: (day: string) => void; today: string; current?: string; booked: BookedJob[]; skip?: string[] }) {
  const counts = useMemo(() => countByDay(booked, skip), [booked, skip]),
    picks = quickPicks({ today, current, counts }),
    strip = Array.from({ length: 14 }, (_, i) => addDays(today, i + 1)),
    onDay = booked
      .filter((job) => day && job.start && !skip.includes(job.id) && dayKeyOf(job.start) === day)
      .sort((a, b) => a.start.localeCompare(b.start));
  return (
    <div className="rs-chooser">
      <div className="rs-picks">
        {picks.map((pick) => (
          <button type="button" key={pick.label} className={`rs-pick ${day === pick.day ? "active" : ""}`} onClick={() => setDay(pick.day)}>
            <b>{pick.label}</b>
            <small>{pick.hint}</small>
          </button>
        ))}
      </div>
      <div className="rs-strip" role="listbox" aria-label="Next two weeks">
        {strip.map((key) => (
          <button
            type="button"
            role="option"
            aria-selected={day === key}
            key={key}
            className={`rs-day ${day === key ? "active" : ""} ${[0].includes(weekdayOf(key)) ? "rest" : ""} ${key === current ? "current" : ""}`}
            onClick={() => setDay(key)}
          >
            <small>{dayLabel(key).split(",")[0]}</small>
            <b>{Number(key.slice(8))}</b>
            <span>{counts[key] ? counts[key] : "–"}</span>
          </button>
        ))}
      </div>
      <label className="ds-field rs-any">
        Or pick any date
        <input type="date" value={day} min={today} onChange={(e) => e.target.value && setDay(e.target.value)} />
      </label>
      {day && (
        <div className="rs-booked">
          <b>
            {dayLabel(day, "long")}: {jobs(onDay.length).toLowerCase()}
          </b>
          {onDay.slice(0, 6).map((job) => (
            <small key={job.kind + job.id}>
              {formatCareDateTime(job.start, { hour: "numeric", minute: "2-digit" })} · {job.name}
              {job.kind === "touchup" ? " (touch-up)" : job.kind === "job" ? " (one-time)" : ""}
              {job.tech ? ` · ${job.tech}` : ""}
            </small>
          ))}
          {onDay.length > 6 && <small>and {onDay.length - 6} more</small>}
        </div>
      )}
    </div>
  );
}

export function Drawer({ children, close, label }: { children: React.ReactNode; close: () => void; label: string }) {
  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" onClick={close} aria-label={label} />
      <aside className="ds-drawer rs-drawer" role="dialog" aria-modal="true" aria-label={label}>
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" onClick={close} aria-label={label}>
          <DrawerBack close={close} />
        </button>
        {children}
      </aside>
    </div>
  );
}

export function ReschedulePanel({ kind, row, organizationId, showToast, close, request }: { kind: ScheduleKind; row: any; organizationId: string; showToast: (s: string) => void; close: () => void; request?: TechRequest }) {
  const today = dayKeyOf(new Date()),
    current = dayKeyOf(row.scheduled_start),
    missed = isMissed(row, today),
    booked = useBookedDays(organizationId, today),
    initialFrom = timeOf(row.scheduled_start) || "09:00",
    initialTo = timeOf(row.scheduled_end) || (row.scheduled_start ? "" : "11:00");
  const [day, setDay] = useState(
      request?.suggested_day && request.suggested_day >= today ? request.suggested_day : current && current >= today ? current : "",
    ),
    [from, setFrom] = useState(initialFrom),
    [to, setTo] = useState(initialTo),
    [tech, setTech] = useState(techOf(kind, row)),
    [notify, setNotify] = useState(true),
    [saving, setSaving] = useState(false);
  // Saving any new date settles the technician's request (a database trigger
  // marks it approved), so nothing else is needed here.
  const finish = (result: { ok: boolean; message: string }) => {
    setSaving(false);
    showToast(result.message);
    if (result.ok) {
      announceScheduleChange();
      close();
    }
  };
  const save = async () => {
    if (!day) return showToast("Pick a new day first.");
    if (!from) return showToast("Add the arrival time.");
    if (to && to <= from) return showToast("The arrival window has to end after it starts.");
    setSaving(true);
    finish(
      await saveScheduleChange(
        kind,
        row,
        { scheduled_start: zonedIso(day, from), scheduled_end: to ? zonedIso(day, to) : null, technician: tech },
        notify,
      ),
    );
  };
  const unschedule = async () => {
    setSaving(true);
    finish(await saveScheduleChange(kind, row, { scheduled_start: null, scheduled_end: null, technician: tech }, notify));
  };
  const first = row.members?.first_name || "the member";
  return (
    <div className="ds-drawer-body">
      <div className="ds-drawer-head">
        <h2>{row.scheduled_start ? "Reschedule" : "Schedule"} {NOUN[kind]}</h2>
        <p>
          <b>{personName(row)}</b> · {itemTitle(kind, row)}
        </p>
        {row.properties?.address_line1 && <p>{[row.properties.address_line1, row.properties.city].filter(Boolean).join(", ")}</p>}
        {request && (
          <div className="ds-callout rs-request">
            <Icon name="calendar" size={16} />
            <div>
              <b>{request.technician_name || "Your technician"} can&apos;t make it</b>
              <p>
                {request.suggested_day ? `Suggests ${dayLabel(request.suggested_day, "long")}. ` : "No day suggested. "}
                {request.reason || ""}
              </p>
            </div>
          </div>
        )}
        <div className="rs-now">
          <span>Now: {row.scheduled_start ? `${formatCareDateTime(row.scheduled_start, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ${zoneLabel()}` : "No date yet"}</span>
          {missed ? <StatusPill status="missed" label="Missed" tone="bad" /> : <StatusPill status={row.status} />}
        </div>
      </div>
      <h3 className="rs-h">Pick a new day</h3>
      <DayChooser day={day} setDay={setDay} today={today} current={current} booked={booked} skip={[row.id]} />
      <div className="ds-form-grid rs-times">
        <label className="ds-field">
          Arrival from
          <input type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="ds-field">
          Arrival until
          <input type="time" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="ds-field rs-wide">
          Technician
          <TechnicianSelect organizationId={organizationId} value={tech} onChange={setTech} />
        </label>
      </div>
      <DontNotify checked={!notify} onChange={(quiet) => setNotify(!quiet)} who={first} hint={`Leave unchecked to text and email ${first} the new date (only where they allow texts or emails).`} />
      <div className="ds-form-actions rs-actions">
        {kind !== "touchup" && row.scheduled_start && (
          <button className="ds-btn ds-btn-ghost" disabled={saving} onClick={unschedule}>
            Take off calendar
          </button>
        )}
        <button className="ds-btn ds-btn-primary" disabled={saving || !day} onClick={save}>
          {saving ? "Saving…" : day ? `Move to ${dayLabel(day)}` : "Pick a day"}
        </button>
      </div>
    </div>
  );
}

// Mounted once in the admin shell. Listens for openReschedule calls from any
// screen, loads the item and shows the panel.
export function RescheduleHost({ organizationId, showToast }: { organizationId: string; showToast: (s: string) => void }) {
  const [target, setTarget] = useState<(ScheduleTarget & { row: any }) | null>(null);
  useEffect(() => {
    const listener = async (event: Event) => {
      const { kind, id, request } = (event as CustomEvent<ScheduleTarget>).detail || ({} as ScheduleTarget);
      if (!id) return;
      const { data, error } = await db
        .from(TABLE[kind])
        .select("*,members!inner(first_name,last_name,organization_id),properties(address_line1,city)")
        .eq("id", id)
        .eq("members.organization_id", organizationId)
        .maybeSingle();
      if (error || !data) return showToast(`That ${NOUN[kind]} could not be opened.`);
      setTarget({ kind, id, request, row: data });
    };
    window.addEventListener(OPEN_EVENT, listener);
    return () => window.removeEventListener(OPEN_EVENT, listener);
  }, [organizationId]);
  if (!target) return null;
  const close = () => setTarget(null);
  return (
    <Drawer close={close} label="Close reschedule">
      <ReschedulePanel key={target.id} kind={target.kind} row={target.row} request={target.request} organizationId={organizationId} showToast={showToast} close={close} />
    </Drawer>
  );
}

// Rain day: moves several of one day's stops (plan visits, one-time jobs and
// touch-ups) to another day in one go, keeping each arrival time, and tells
// each customer.
export function MoveDayDialog({ fromDay, visits, organizationId, showToast, close }: { fromDay: string; visits: any[]; organizationId: string; showToast: (s: string) => void; close: () => void }) {
  const today = dayKeyOf(new Date()),
    movable = visits.filter((v) => !["completed", "cancelled", "in_progress", "declined"].includes(v.status)),
    booked = useBookedDays(organizationId, today),
    [day, setDay] = useState(""),
    [picked, setPicked] = useState<string[]>(() => movable.map((v) => v.id)),
    [notify, setNotify] = useState(true),
    [saving, setSaving] = useState(false);
  const run = async () => {
    if (!day) return showToast("Pick the day to move them to.");
    const rows = movable.filter((v) => picked.includes(v.id));
    if (!rows.length) return showToast("Pick at least one stop to move.");
    setSaving(true);
    let moved = 0,
      told = 0;
    const failed: string[] = [];
    for (const row of rows) {
      const kind: ScheduleKind = row.kind === "job" ? "job" : row.kind === "touchup" ? "touchup" : "visit";
      const result = await saveScheduleChange(kind, row, moveToDay(row.scheduled_start, row.scheduled_end, day), notify);
      if (!result.ok) failed.push(personName(row));
      else {
        moved++;
        if (/^Member (texted|emailed)/.test(result.delivery || "")) told++;
      }
    }
    setSaving(false);
    announceScheduleChange();
    showToast(
      `Moved ${moved} stop${moved === 1 ? "" : "s"} to ${dayLabel(day)}.${notify ? ` ${told} customer${told === 1 ? "" : "s"} texted or emailed.` : ""}${failed.length ? ` Could not move: ${failed.join(", ")}.` : ""}`,
    );
    if (!failed.length) close();
  };
  return (
    <Drawer close={close} label="Close move day">
      <div className="ds-drawer-body">
        <div className="ds-drawer-head">
          <h2>Move this day</h2>
          <p>Rain or a crew out? Move the visits, jobs and touch-ups on {dayLabel(fromDay, "long")} to another day. Each keeps its arrival time.</p>
        </div>
        {!movable.length ? (
          <div className="ds-empty-state">Nothing left to move on this day.</div>
        ) : (
          <>
            <h3 className="rs-h">Stops to move</h3>
            <div className="rs-checks">
              {movable.map((v) => (
                <label key={v.id} className="rs-check">
                  <input
                    type="checkbox"
                    aria-label={`Move ${personName(v)}`}
                    checked={picked.includes(v.id)}
                    onChange={(e) => setPicked((ids) => (e.target.checked ? [...ids, v.id] : ids.filter((id) => id !== v.id)))}
                  />
                  <span>
                    <b>{personName(v)}</b>
                    <small>
                      {formatCareDateTime(v.scheduled_start, { hour: "numeric", minute: "2-digit" })} · {v.title}
                    </small>
                  </span>
                </label>
              ))}
            </div>
            <h3 className="rs-h">Move them to</h3>
            <DayChooser day={day} setDay={setDay} today={today} current={fromDay} booked={booked} skip={picked} />
            <DontNotify checked={!notify} onChange={(quiet) => setNotify(!quiet)} who="these members" hint="Leave unchecked to text and email each member their new date." />
            <div className="ds-form-actions rs-actions">
              <button className="ds-btn ds-btn-primary" disabled={saving || !day || !picked.length} onClick={run}>
                {saving ? "Moving…" : day ? `Move ${picked.length} to ${dayLabel(day)}` : "Pick a day"}
              </button>
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}
