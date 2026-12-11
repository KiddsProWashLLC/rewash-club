"use client";
import { companyTimeZone } from "./company-time.mjs";
import { Icon } from "./theme/icons";
import { Empty, PageHead, Stat, StatusPill } from "./theme/ui";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { careInputToIso, formatCareDateTime } from "./local-date-time-input";
import DeferServiceDialog from "./defer-service-dialog";
import { publishVisitReport } from "./visit-report";
import { describeDelivery } from "./member-alert";
import { MoveDayDialog, openReschedule, useScheduleChanged } from "./reschedule";
import { openRecord } from "./admin-links";
import { TouchupFieldActions } from "./touchup-field";
import { RouteMove, RouteTools, routeKeyOf, UNASSIGNED, useRoutePlan } from "./route-plan";

const TODAY_WORK_KEY = "rewash:today-work";
const readTodayWork = () => {
  if (typeof window === "undefined") return {} as any;
  try {
    return JSON.parse(sessionStorage.getItem(TODAY_WORK_KEY) || "{}");
  } catch {
    return {} as any;
  }
};
const statusLabel = (value: string) =>
  value.replaceAll("_", " ").replace(/\b\w/g, (x) => x.toUpperCase());
const memberName = (visit: any) =>
  `${visit.members?.first_name || ""} ${visit.members?.last_name || ""}`.trim() ||
  "Service-plan member";
const address = (visit: any) =>
  [
    visit.properties?.address_line1,
    visit.properties?.city,
    visit.properties?.state,
  ]
    .filter(Boolean)
    .join(", ");
const dateKey = (date: Date) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: companyTimeZone(),
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(date)
      .filter((x) => x.type !== "literal")
      .map((x) => [x.type, x.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const shiftDay = (key: string, amount: number) => {
  const [year, month, day] = key.split("-").map(Number),
    date = new Date(year, month - 1, day + amount, 12);
  return dateKey(date);
};
const dateLabel = (key: string) =>
  new Date(`${key}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

export default function TodayOperations({
  organizationId,
  showToast,
  navigate,
  programName = "Service Plan",
}: {
  organizationId: string;
  showToast: (s: string) => void;
  navigate: (s: string) => void;
  programName?: string;
}) {
  const [day, setDay] = useState(
      () => readTodayWork().day || dateKey(new Date()),
    ),
    [visits, setVisits] = useState<any[]>([]),
    [selectedId, setSelectedId] = useState(
      () => readTodayWork().selectedId || "",
    ),
    [loading, setLoading] = useState(true),
    [working, setWorking] = useState(false),
    [confirming, setConfirming] = useState(false),
    [checkAll, setCheckAll] = useState(true),
    [undoing, setUndoing] = useState(false),
    [priorStatus, setPriorStatus] = useState<Record<string, string>>({}),
    [deferService, setDeferService] = useState<any>(null),
    [photoNote, setPhotoNote] = useState(() => readTodayWork().photoNote || ""),
    [photoStage, setPhotoStage] = useState(
      () => readTodayWork().photoStage || "before",
    ),
    [uploading, setUploading] = useState(false),
    [movingDay, setMovingDay] = useState(false),
    [routePick, setRoutePick] = useState<string>(() => readTodayWork().route || "");
  const load = async (preferred?: string) => {
    setLoading(true);
    // Midnight to midnight Eastern, with the right offset in both summer and winter.
    const start = careInputToIso(`${day}T00:00`),
      end = careInputToIso(`${shiftDay(day, 1)}T00:00`);
    const { data, error } = await db
      .from("visits")
      .select(
        "*,members!inner(first_name,last_name,email,phone,organization_id),properties(*),visit_services!visit_services_visit_id_fkey(id,service_name,completed,sort_order),photos(id,stage,caption,category)",
      )
      .eq("members.organization_id", organizationId)
      .gte("scheduled_start", start)
      .lt("scheduled_start", end)
      .neq("status", "cancelled")
      .order("scheduled_start");
    // Scheduled touch-ups run on the same route as visits.
    const touchSelect = "*,members!inner(first_name,last_name,email,phone,organization_id),properties(*)";
    const touchQuery = (select: string) =>
      db
        .from("touchup_requests")
        .select(select)
        .eq("members.organization_id", organizationId)
        .gte("scheduled_start", start)
        .lt("scheduled_start", end)
        .not("status", "in", "(declined,cancelled)");
    let touches = await touchQuery(`${touchSelect},photos(id,stage,caption,category)`);
    if (touches.error) touches = await touchQuery(touchSelect);
    const touchRows = ((touches.data || []) as any[]).map((t) => ({
      ...t,
      kind: "touchup",
      title: `Touch-up: ${t.issue_type || "request"}`,
      technician_name: t.assigned_staff_name,
      visit_services: [],
      photos: t.photos || [],
    }));
    // One-time jobs are stops on the same route too.
    const jobs = await db
      .from("jobs")
      .select("*,members(first_name,last_name,email,phone),properties(*)")
      .eq("organization_id", organizationId)
      .gte("scheduled_start", start)
      .lt("scheduled_start", end)
      .neq("status", "cancelled");
    const jobRows = ((jobs.data || []) as any[]).map((j) => ({
      ...j,
      kind: "job",
      title: `One-time: ${j.title || "job"}`,
      visit_services: [],
      photos: [],
    }));
    if (error) {
      showToast("Today’s jobs could not be loaded.");
      setVisits([...touchRows, ...jobRows]);
    } else {
      const rows = [...(data || []), ...touchRows, ...jobRows].sort((a: any, b: any) =>
        String(a.scheduled_start).localeCompare(String(b.scheduled_start)),
      );
      setVisits(rows);
      const keep = preferred || selectedId;
      setSelectedId(rows.some((v) => v.id === keep) ? keep : rows[0]?.id || "");
    }
    setLoading(false);
  };
  useEffect(() => {
    void load();
  }, [day, organizationId]);
  useScheduleChanged(() => void load());
  useEffect(() => {
    sessionStorage.setItem(
      TODAY_WORK_KEY,
      JSON.stringify({ day, selectedId, photoNote, photoStage, route: routePick }),
    );
  }, [day, selectedId, photoNote, photoStage, routePick]);
  // Each technician drives their own route. With one route on the day it is
  // picked for you; with several, pick one to put it in order.
  const routes = useMemo(() => {
    const found = new Map<string, { key: string; name: string; count: number }>();
    for (const v of visits) {
      const key = routeKeyOf(v.technician_name);
      const row = found.get(key) || { key, name: key === UNASSIGNED ? "No technician" : String(v.technician_name).trim(), count: 0 };
      row.count++;
      found.set(key, row);
    }
    return [...found.values()].sort((a, b) => (a.key === UNASSIGNED ? 1 : b.key === UNASSIGNED ? -1 : a.name.localeCompare(b.name)));
  }, [visits]);
  const routeKey = routes.length === 1 ? routes[0].key : routes.some((r) => r.key === routePick) ? routePick : null;
  const routeStops = useMemo(
    () =>
      visits
        .filter((v) => !routeKey || routeKeyOf(v.technician_name) === routeKey)
        .map((v) => ({ ...v, address: address(v) })),
    [visits, routeKey],
  );
  const plan = useRoutePlan({ day, routeKey, stops: routeStops, organizationId });
  const selected = visits.find((v) => v.id === selectedId),
    completed = visits.filter((v) => v.status === "completed").length,
    inProgress = visits.filter((v) =>
      ["on_the_way", "in_progress"].includes(v.status),
    ).length,
    remaining = visits.length - completed;
  const progress = useMemo(() => {
    if (!selected?.visit_services?.length) return 0;
    return Math.round(
      (selected.visit_services.filter((s: any) => s.completed).length /
        selected.visit_services.length) *
        100,
    );
  }, [selected]);
  const setStatus = async (status: string) => {
    if (!selected) return;
    // Remember where it came from, so Undo puts it back exactly there (a
    // visit finished in one tap goes back to Scheduled, not In progress).
    if (selected.status !== status) {
      const from = selected.status;
      setPriorStatus((all) => ({ ...all, [selected.id]: from }));
    }
    setWorking(true);
    const completedAt =
        status === "completed" ? new Date().toISOString() : null,
      changes: any = { status, updated_at: new Date().toISOString() };
    if (status === "completed") changes.completed_at = completedAt;
    const { error } = await db
      .from("visits")
      .update(changes)
      .eq("id", selected.id);
    if (error) {
      setWorking(false);
      return showToast("Job status could not be updated.");
    }
    setVisits((current) =>
      current.map((visit) =>
        visit.id === selected.id
          ? { ...visit, status, completed_at: completedAt }
          : visit,
      ),
    );
    const copy =
        status === "on_the_way"
          ? "Your technician is on the way."
          : status === "in_progress"
            ? `Work has started on your ${programName} visit.`
            : `Your ${programName} visit has been completed. The report will be available after it is reviewed.`,
      { error: noticeError } = await db.from("notifications").insert({
        member_id: selected.member_id,
        title: `${selected.title}: ${statusLabel(status)}`,
        body: copy,
        kind: "visit",
        target_type: "visit",
        target_id: selected.id,
      });
    const { data, error: sendError } = await db.functions.invoke(
        "send-visit-status-email",
        {
          body: {
            visit_id: selected.id,
            status,
            origin: window.location.origin,
          },
        },
      ),
      deliveryError = data?.error || sendError?.message || "";
    setWorking(false);
    if (deliveryError)
      showToast(
        `Status saved${noticeError ? "" : " and portal alert created"}, but text/email delivery failed: ${deliveryError}`,
      );
    else if (noticeError)
      showToast(
        "Text and email sent, but the portal alert could not be created.",
      );
    else
      showToast(
        `${statusLabel(status)} saved. ${describeDelivery(data?.sms, data?.email)}`,
      );
  };
  const toggleService = async (service: any) => {
    if (!selected) return;
    const next = !service.completed,
      previous = visits;
    setVisits((current) =>
      current.map((visit) =>
        visit.id === selected.id
          ? {
              ...visit,
              visit_services: visit.visit_services.map((item: any) =>
                item.id === service.id ? { ...item, completed: next } : item,
              ),
            }
          : visit,
      ),
    );
    const { error } = await db
      .from("visit_services")
      .update({ completed: next })
      .eq("id", service.id);
    if (error) {
      setVisits(previous);
      return showToast("Checklist item could not be updated.");
    }
    showToast(
      next
        ? `${service.service_name} completed.`
        : `${service.service_name} reopened.`,
    );
  };
  // Finishing from an earlier step (forgot On my way / Start work) skips
  // straight to completed. The skipped steps send nothing, so the member only
  // gets the "visit complete" alert, never a late "on the way" text.
  const skipping = Boolean(
    selected && !["in_progress", "completed", "cancelled"].includes(selected.status),
  );
  const completeJob = () => {
    if (!selected) return;
    const unfinished = (selected.visit_services || []).filter(
      (service: any) => !service.completed,
    );
    if (unfinished.length || skipping) {
      setCheckAll(skipping);
      return setConfirming(true);
    }
    void setStatus("completed");
  };
  const finishVisit = async () => {
    if (!selected) return;
    setConfirming(false);
    const unfinished = (selected.visit_services || []).filter(
      (service: any) => !service.completed,
    );
    if (checkAll && unfinished.length) {
      setWorking(true);
      const { error } = await db
        .from("visit_services")
        .update({ completed: true })
        .eq("visit_id", selected.id)
        .eq("completed", false);
      if (error) {
        setWorking(false);
        return showToast("The checklist could not be checked off, so the visit was not finished.");
      }
      setVisits((current) =>
        current.map((visit) =>
          visit.id === selected.id
            ? {
                ...visit,
                visit_services: visit.visit_services.map((item: any) => ({
                  ...item,
                  completed: true,
                })),
              }
            : visit,
        ),
      );
    }
    void setStatus("completed");
  };
  const publishReport = async () => {
    if (!selected) return;
    setWorking(true);
    const { error, delivery } = await publishVisitReport(
      db,
      selected,
      programName,
    );
    setWorking(false);
    if (error) return showToast(error);
    const publishedAt = new Date().toISOString();
    setVisits((current) =>
      current.map((visit) =>
        visit.id === selected.id
          ? { ...visit, report_published_at: publishedAt }
          : visit,
      ),
    );
    showToast(
      `Service report published to the member. ${delivery || ""}`.trim(),
    );
  };
  // The status before the last change made on this screen; otherwise one
  // step back, with "Scheduled" before On the way (Confirmed may never have
  // happened).
  const undoTarget = (row: any) =>
    priorStatus[row.id] ||
    (row.status === "completed"
      ? "in_progress"
      : row.status === "in_progress"
        ? "on_the_way"
        : "scheduled");
  const undoStatus = async () => {
    if (!selected) return;
    const previous = undoTarget(selected);
    const doneId = selected.id;
    setPriorStatus((all) => {
      const next = { ...all };
      delete next[doneId];
      return next;
    });
    setWorking(true);
    const changes: any = {
      status: previous,
      completed_at: null,
      updated_at: new Date().toISOString(),
    };
    if (selected.status === "completed") changes.report_published_at = null;
    const { error } = await db
      .from("visits")
      .update(changes)
      .eq("id", selected.id);
    setWorking(false);
    setUndoing(false);
    if (error) return showToast("The job status could not be reversed.");
    setVisits((current) =>
      current.map((visit) =>
        visit.id === selected.id ? { ...visit, ...changes } : visit,
      ),
    );
    showToast(
      `Job returned to ${statusLabel(previous)}. No new customer alert was sent.`,
    );
  };
  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!files.length || !selected) return;
    if (files.some((file) => file.size > 25 * 1024 * 1024))
      return showToast("Each photo must be smaller than 25 MB.");
    setUploading(true);
    let uploaded = 0,
      firstError = "";
    for (const [index, file] of files.entries()) {
      const path = `${selected.member_id}/${selected.id}/${Date.now()}-${index}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "-")}`;
      const { error } = await db.storage.from("care-photos").upload(path, file);
      if (error) {
        firstError ||= error.message;
        continue;
      }
      const { error: recordError } = await db
        .from("photos")
        .insert({
          member_id: selected.member_id,
          property_id: selected.property_id,
          visit_id: selected.kind === "touchup" ? null : selected.id,
          touchup_id: selected.kind === "touchup" ? selected.id : null,
          storage_path: path,
          caption:
            photoNote.trim() || `${statusLabel(photoStage)} ${selected.kind === "touchup" ? "touch-up" : "service"} photo`,
          category: selected.kind === "touchup" ? "Touch-up" : "Service visit",
          stage: photoStage,
        });
      if (recordError) {
        firstError ||= recordError.message;
        await db.storage.from("care-photos").remove([path]);
      } else uploaded++;
    }
    setUploading(false);
    if (!uploaded)
      return showToast(
        `Photos could not be uploaded${firstError ? `: ${firstError}` : "."}`,
      );
    setPhotoNote("");
    showToast(
      `${uploaded} ${statusLabel(photoStage).toLowerCase()} photo${uploaded === 1 ? "" : "s"} added.${uploaded < files.length ? ` ${files.length - uploaded} could not be added.` : ""}`,
    );
    await load(selected.id);
  };
  const time = (value?: string) =>
    value
      ? formatCareDateTime(value, { hour: "numeric", minute: "2-digit", hour12: true })
      : "Open";
  const isToday = day === dateKey(new Date());
  return (
    <section className="today-page ds-page">
      <PageHead
        title={isToday ? "Today" : dateLabel(day)}
        subtitle={isToday ? dateLabel(day) : "Work day"}
        actions={
          <div className="ds-day-picker">
            {visits.some((v) => !v.kind && !["completed", "cancelled", "in_progress"].includes(v.status)) && (
              <button className="ds-btn ds-btn-sm" onClick={() => setMovingDay(true)}>
                Rain day? Move this day
              </button>
            )}
            <button className="ds-btn ds-btn-sm" onClick={() => setDay(shiftDay(day, -1))} aria-label="Previous day">
              <Icon name="back" size={16} />
            </button>
            <button className="ds-btn ds-btn-sm" disabled={isToday} onClick={() => setDay(dateKey(new Date()))}>
              Today
            </button>
            <button className="ds-btn ds-btn-sm" onClick={() => setDay(shiftDay(day, 1))} aria-label="Next day">
              <Icon name="chevron" size={16} />
            </button>
          </div>
        }
      />
      <div className="ds-stats">
        <Stat label="Jobs on route" value={visits.length} />
        <Stat label="Active now" value={inProgress} />
        <Stat label="Still to do" value={remaining} />
        <Stat label="Completed" value={completed} tone="ok" sub={visits.length ? `${Math.round((completed / visits.length) * 100)}% of the day` : undefined} />
      </div>
      {loading ? (
        <section className="ds-card"><Empty>Loading the route…</Empty></section>
      ) : !visits.length ? (
        <section className="ds-card">
          <div className="ds-empty-state">
            <b style={{ display: "block", color: "var(--ds-ink)", marginBottom: 4 }}>No jobs scheduled</b>
            This day is clear. Schedule a visit or choose another day.
            <div style={{ marginTop: 14 }}>
              <button className="ds-btn" onClick={() => navigate("Schedule")}>Open schedule</button>
            </div>
          </div>
        </section>
      ) : (
        <div className="ds-split">
          <section className="ds-card ds-split-list" aria-label="Route">
            <div className="ds-card-head">
              <h2>Route</h2>
              <span className="ds-card-meta">
                {plan.ordered.length} stop{plan.ordered.length === 1 ? "" : "s"}
              </span>
              <div className="ds-card-actions">
                <button className="ds-link" onClick={() => navigate("Schedule")}>
                  Calendar <Icon name="chevron" size={14} />
                </button>
              </div>
            </div>
            {routes.length > 1 && (
              <div className="ds-seg route-picker" role="group" aria-label="Whose route">
                <button
                  className={!routeKey ? "active" : ""}
                  aria-pressed={!routeKey}
                  disabled={plan.reordering}
                  onClick={() => setRoutePick("")}
                >
                  Everyone <small>{visits.length}</small>
                </button>
                {routes.map((r) => (
                  <button
                    key={r.key}
                    className={routeKey === r.key ? "active" : ""}
                    aria-pressed={routeKey === r.key}
                    disabled={plan.reordering}
                    onClick={() => setRoutePick(r.key)}
                  >
                    {r.name} <small>{r.count}</small>
                  </button>
                ))}
              </div>
            )}
            {routeKey ? (
              <RouteTools plan={plan} label={routes.length > 1 ? routes.find((r) => r.key === routeKey)?.name : undefined} />
            ) : (
              <p className="route-tools-hint route-tools-pick">Pick a technician above to put their stops in route order.</p>
            )}
            <div className="ds-list">
              {plan.ordered.map((visit: any, index: number) => (
                <div key={visit.id} className={`route-row ${plan.reordering ? "is-reordering" : ""}`}>
                  <button
                    className={`ds-route-pick ${selectedId === visit.id ? "active" : ""}`}
                    aria-current={selectedId === visit.id ? "true" : undefined}
                    onClick={() => setSelectedId(visit.id)}
                  >
                    <span className={`ds-step ${visit.status === "completed" ? "done" : ""}`}>
                      {visit.status === "completed" ? <Icon name="check" size={14} /> : index + 1}
                    </span>
                    <span className="ds-item-body">
                      <small className="ds-time">
                        {time(visit.scheduled_start)}
                        {!routeKey && routes.length > 1 && ` · ${visit.technician_name || "No technician"}`}
                      </small>
                      <b>{memberName(visit)}</b>
                      <small>
                        {visit.title} · {visit.properties?.address_line1 || "Property pending"}
                      </small>
                    </span>
                    {!plan.reordering && <StatusPill status={visit.status} />}
                  </button>
                  {plan.reordering && <RouteMove plan={plan} stop={visit} index={index} count={plan.ordered.length} />}
                </div>
              ))}
            </div>
          </section>
          {selected && (
            <section className="ds-card ds-split-detail" aria-label="Selected job">
              <div className="ds-job-head">
                <div>
                  <h2>
                    {memberName(selected)} <span>· {selected.title}</span>
                  </h2>
                  <p>
                    {time(selected.scheduled_start)} – {time(selected.scheduled_end)} ·{" "}
                    {selected.technician_name || "No technician assigned"}
                  </p>
                  <p>{address(selected) || "Property pending"}</p>
                </div>
                <StatusPill status={selected.status} />
              </div>
              {selected.kind === "job" ? (
                <div className="ds-job-actions">
                  <a
                    className="ds-btn"
                    href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address(selected))}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Directions
                  </a>
                  {selected.members?.phone && (
                    <a className="ds-btn" href={`tel:${selected.members.phone}`}>
                      Call customer
                    </a>
                  )}
                </div>
              ) : selected.kind === "touchup" ? (
                <TouchupFieldActions
                  touchup={selected}
                  showToast={showToast}
                  onChanged={(changes) =>
                    setVisits((current) =>
                      current.map((v) => (v.id === selected.id ? { ...v, ...changes } : v)),
                    )
                  }
                  extra={
                    !["in_progress", "completed", "declined"].includes(selected.status) && (
                      <button className="ds-btn" onClick={() => openReschedule({ kind: "touchup", id: selected.id })}>
                        Reschedule
                      </button>
                    )
                  }
                />
              ) : (
              <div className="ds-job-actions">
                {!["on_the_way", "in_progress", "completed"].includes(selected.status) && (
                  <button className="ds-btn ds-btn-primary" disabled={working} onClick={() => setStatus("on_the_way")}>
                    On my way
                  </button>
                )}
                {selected.status === "on_the_way" && (
                  <button className="ds-btn ds-btn-primary" disabled={working} onClick={() => setStatus("in_progress")}>
                    Start work
                  </button>
                )}
                {selected.status === "in_progress" && (
                  <button className="ds-btn ds-btn-primary ds-btn-ok" disabled={working} onClick={completeJob}>
                    <Icon name="check" size={16} /> Complete job
                  </button>
                )}
                {skipping && (
                  <button className="ds-btn ds-btn-finish" disabled={working} onClick={completeJob}>
                    <Icon name="check" size={16} /> Finish visit
                  </button>
                )}
                {selected.status === "completed" && !selected.report_published_at && (
                  <button className="ds-btn ds-btn-primary" disabled={working} onClick={() => void publishReport()}>
                    Publish report to member
                  </button>
                )}
                <a
                  className="ds-btn"
                  href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address(selected))}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Directions
                </a>
                {selected.members?.phone && (
                  <a className="ds-btn" href={`tel:${selected.members.phone}`}>
                    Call member
                  </a>
                )}
                {!["in_progress", "completed", "cancelled"].includes(selected.status) && (
                  <button className="ds-btn" onClick={() => openReschedule({ kind: "visit", id: selected.id })}>
                    Reschedule
                  </button>
                )}
                {["on_the_way", "in_progress", "completed"].includes(selected.status) && (
                  <button className="ds-btn ds-btn-ghost" disabled={working} onClick={() => setUndoing(true)}>
                    Undo last status
                  </button>
                )}
              </div>
              )}
              {selected.kind === "touchup" && (selected.description || selected.member_note) && (
                <div className="ds-callouts">
                  {selected.description && (
                    <div className="ds-callout">
                      <Icon name="sparkle" size={16} />
                      <div>
                        <b>What the member reported</b>
                        <p>{selected.description}</p>
                      </div>
                    </div>
                  )}
                  {selected.member_note && (
                    <div className="ds-callout">
                      <Icon name="inbox" size={16} />
                      <div>
                        <b>Note sent to the member</b>
                        <p>{selected.member_note}</p>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {(selected.properties?.access_notes || selected.properties?.gate_code || selected.preparation_instructions) && (
                <div className="ds-callouts">
                  {(selected.properties?.access_notes || selected.properties?.gate_code) && (
                    <div className="ds-callout">
                      <Icon name="home" size={16} />
                      <div>
                        <b>Access notes</b>
                        {selected.properties.gate_code && (
                          <p>
                            Gate code: <span className="cp-gate">{selected.properties.gate_code}</span>
                          </p>
                        )}
                        {selected.properties.access_notes && <p>{selected.properties.access_notes}</p>}
                      </div>
                    </div>
                  )}
                  {selected.preparation_instructions && (
                    <div className="ds-callout">
                      <Icon name="alert" size={16} />
                      <div>
                        <b>Member preparation</b>
                        <p>{selected.preparation_instructions}</p>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {!selected.kind && (
              <div className="ds-job-section">
                <div className="ds-job-section-head">
                  <h3>Checklist</h3>
                  <span className="ds-card-meta">{progress}% done</span>
                </div>
                <div className="ds-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                  <i style={{ width: `${progress}%` }} />
                </div>
                <div className="ds-task-list">
                  {[...(selected.visit_services || [])]
                    .sort((a: any, b: any) => (a.sort_order || 0) - (b.sort_order || 0))
                    .map((service: any) => (
                      <div className={`ds-task ${service.completed ? "done" : ""}`} key={service.id}>
                        <button
                          className="ds-task-check"
                          aria-pressed={service.completed}
                          onClick={() => toggleService(service)}
                        >
                          <span className="ds-tick">{service.completed && <Icon name="check" size={14} />}</span>
                          <b>{service.service_name}</b>
                        </button>
                        {!service.completed && (
                          <button className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => setDeferService(service)}>
                            Move to another visit
                          </button>
                        )}
                      </div>
                    ))}
                  {!selected.visit_services?.length && (
                    <p className="ds-note">No checklist has been created for this visit.</p>
                  )}
                </div>
              </div>
              )}
              {selected.kind !== "job" && (
              <div className="ds-job-section">
                <div className="ds-job-section-head">
                  <h3>Photos</h3>
                  <span className="ds-card-meta">{selected.photos?.length || 0} uploaded</span>
                </div>
                <div className="ds-photo-row">
                  <select
                    aria-label="Photo type"
                    value={photoStage}
                    onChange={(e) => setPhotoStage(e.target.value)}
                  >
                    <option value="before">Before</option>
                    <option value="after">After</option>
                    <option value="other">Other</option>
                  </select>
                  <input
                    aria-label="Photo description"
                    placeholder="Note for these photos (optional)"
                    value={photoNote}
                    onChange={(e) => setPhotoNote(e.target.value)}
                  />
                  <label className={`ds-btn ds-file-btn ${uploading ? "is-disabled" : ""}`}>
                    <Icon name="photo" size={16} />
                    {uploading ? "Uploading…" : "Add photos"}
                    <input
                      type="file"
                      accept="image/*,.heic,.heif"
                      multiple
                      disabled={uploading}
                      onChange={upload}
                    />
                  </label>
                </div>
                {selected.photos?.length > 0 && (
                  <div className="ds-chips">
                    {selected.photos.map((photo: any) => (
                      <span className="ds-chip" key={photo.id}>
                        <b>{statusLabel(photo.stage)}</b> {photo.caption}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              )}
              {selected.kind === "job" ? (
                <div className="ds-card-foot">
                  <span className="ds-card-meta">Status, line items, notes and photos live in the one-time job.</span>
                  <button className="ds-btn ds-btn-sm" onClick={() => openRecord(navigate, { section: "Jobs", recordId: selected.id })}>
                    Open job
                  </button>
                </div>
              ) : selected.kind === "touchup" ? (
                <div className="ds-card-foot">
                  <span className="ds-card-meta">Status, technician and notes for the member live in the touch-up.</span>
                  <button className="ds-btn ds-btn-sm" onClick={() => openRecord(navigate, { section: "Operations", touchupId: selected.id, memberId: selected.member_id, tab: "Touch-Ups" })}>
                    Open touch-up
                  </button>
                </div>
              ) : (
              <div className="ds-card-foot">
                <span className="ds-card-meta">Notes, recommendations and the full report live in the visit.</span>
                <button className="ds-btn ds-btn-sm" onClick={() => openRecord(navigate, { section: "Visits", visitId: selected.id, memberId: selected.member_id })}>
                  Open full visit
                </button>
              </div>
              )}
            </section>
          )}
        </div>
      )}
      {confirming && selected && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Cancel completion" onClick={() => setConfirming(false)} />
          <section className="ds-modal" role="dialog" aria-modal="true" aria-labelledby="unfinished-title">
            <h2 id="unfinished-title">
              {skipping ? "Finish this visit now?" : "Some work is still unchecked"}
            </h2>
            {skipping && (
              <p>
                This skips On my way and Start work. {memberName(selected).split(" ")[0] || "The member"} only gets the
                &ldquo;visit complete&rdquo; alert, with no late &ldquo;on the way&rdquo; text.
              </p>
            )}
            {(selected.visit_services || []).some((service: any) => !service.completed) && (
              <>
                <p>{skipping ? "These services aren\u2019t checked off yet:" : "Complete this job anyway? These services aren\u2019t checked off:"}</p>
                <ul>
                  {selected.visit_services
                    .filter((service: any) => !service.completed)
                    .map((service: any) => (
                      <li key={service.id}>{service.service_name}</li>
                    ))}
                </ul>
                <label className="ds-check">
                  <input type="checkbox" checked={checkAll} onChange={(e) => setCheckAll(e.target.checked)} />
                  Check them all off as done
                </label>
              </>
            )}
            <div className="ds-form-actions">
              <button className="ds-btn" onClick={() => setConfirming(false)}>
                Back to checklist
              </button>
              <button
                className="ds-btn ds-btn-primary"
                disabled={working}
                onClick={() => void finishVisit()}
              >
                {skipping ? "Finish visit" : "Complete anyway"}
              </button>
            </div>
          </section>
        </div>
      )}
      {undoing && selected && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Keep current status" onClick={() => setUndoing(false)} />
          <section className="ds-modal" role="dialog" aria-modal="true" aria-labelledby="undo-title">
            <h2 id="undo-title">
              Move back to {statusLabel(undoTarget(selected))}?
            </h2>
            <p>
              This corrects the job and the member portal. Emails already sent can&apos;t be recalled, and no new alert goes out.
            </p>
            <div className="ds-form-actions">
              <button className="ds-btn" onClick={() => setUndoing(false)}>
                Keep current status
              </button>
              <button className="ds-btn ds-btn-primary" disabled={working} onClick={() => void undoStatus()}>
                {working ? "Reversing…" : "Yes, move it back"}
              </button>
            </div>
          </section>
        </div>
      )}
      {deferService && selected && (
        <DeferServiceDialog
          service={deferService}
          sourceVisit={selected}
          programName={programName}
          showToast={showToast}
          onClose={() => setDeferService(null)}
          onMoved={() => load(selected.id)}
        />
      )}
      {movingDay && (
        <MoveDayDialog
          fromDay={day}
          visits={visits}
          organizationId={organizationId}
          showToast={showToast}
          close={() => setMovingDay(false)}
        />
      )}
    </section>
  );
}
