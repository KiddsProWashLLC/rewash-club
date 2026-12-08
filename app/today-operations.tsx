"use client";
import "./today-operations.css";
import "./today-operations-undo.css";
import "./service-plan-custom.css";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { careInputToIso, formatCareDateTime } from "./local-date-time-input";
import DeferServiceDialog from "./defer-service-dialog";
import { publishVisitReport } from "./visit-report";

const EASTERN = "America/New_York";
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
      timeZone: EASTERN,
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
    [undoing, setUndoing] = useState(false),
    [deferService, setDeferService] = useState<any>(null),
    [photoNote, setPhotoNote] = useState(() => readTodayWork().photoNote || ""),
    [photoStage, setPhotoStage] = useState(
      () => readTodayWork().photoStage || "before",
    ),
    [uploading, setUploading] = useState(false);
  const load = async (preferred?: string) => {
    setLoading(true);
    // Midnight to midnight Eastern, with the right offset in both summer and winter.
    const start = careInputToIso(`${day}T00:00`),
      end = careInputToIso(`${shiftDay(day, 1)}T00:00`);
    const { data, error } = await db
      .from("visits")
      .select(
        "*,members!inner(first_name,last_name,email,phone,organization_id),properties(address_line1,city,state,access_notes),visit_services!visit_services_visit_id_fkey(id,service_name,completed,sort_order),photos(id,stage,caption,category)",
      )
      .eq("members.organization_id", organizationId)
      .gte("scheduled_start", start)
      .lt("scheduled_start", end)
      .neq("status", "cancelled")
      .order("scheduled_start");
    if (error) {
      showToast("Today’s jobs could not be loaded.");
      setVisits([]);
    } else {
      const rows = data || [];
      setVisits(rows);
      const keep = preferred || selectedId;
      setSelectedId(rows.some((v) => v.id === keep) ? keep : rows[0]?.id || "");
    }
    setLoading(false);
  };
  useEffect(() => {
    void load();
  }, [day, organizationId]);
  useEffect(() => {
    sessionStorage.setItem(
      TODAY_WORK_KEY,
      JSON.stringify({ day, selectedId, photoNote, photoStage }),
    );
  }, [day, selectedId, photoNote, photoStage]);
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
        `${statusLabel(status)} alert sent by text, email, and in the portal.`,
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
  const completeJob = () => {
    if (!selected) return;
    const unfinished = (selected.visit_services || []).filter(
      (service: any) => !service.completed,
    );
    if (unfinished.length) return setConfirming(true);
    void setStatus("completed");
  };
  const publishReport = async () => {
    if (!selected) return;
    setWorking(true);
    const { error, noticeFailed } = await publishVisitReport(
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
      noticeFailed
        ? "Report published, but its notification could not be created."
        : "Service report published to the member.",
    );
  };
  const undoStatus = async () => {
    if (!selected) return;
    const previous =
      selected.status === "completed"
        ? "in_progress"
        : selected.status === "in_progress"
          ? "on_the_way"
          : "confirmed";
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
          visit_id: selected.id,
          storage_path: path,
          caption:
            photoNote.trim() || `${statusLabel(photoStage)} service photo`,
          category: "Service visit",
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
  return (
    <section className="today-page">
      <div className="today-heading">
        <div>
          <p className="eyebrow">FIELD COMMAND CENTER</p>
          <h1>Today</h1>
          <p>
            Run the day from arrival to completed report—without leaving this
            screen.
          </p>
        </div>
        <div className="today-date-controls">
          <button
            onClick={() => setDay(shiftDay(day, -1))}
            aria-label="Previous day"
          >
            ‹
          </button>
          <button
            className="today-date"
            onClick={() => setDay(dateKey(new Date()))}
          >
            <small>{day === dateKey(new Date()) ? "TODAY" : "WORK DAY"}</small>
            <b>{dateLabel(day)}</b>
          </button>
          <button
            onClick={() => setDay(shiftDay(day, 1))}
            aria-label="Next day"
          >
            ›
          </button>
        </div>
      </div>
      <div className="today-kpis">
        <article>
          <b>{visits.length}</b>
          <span>Jobs on route</span>
        </article>
        <article>
          <b>{inProgress}</b>
          <span>Active now</span>
        </article>
        <article>
          <b>{remaining}</b>
          <span>Still remaining</span>
        </article>
        <article className="complete">
          <b>{completed}</b>
          <span>Completed</span>
        </article>
      </div>
      {loading ? (
        <div className="today-empty">Preparing the field board…</div>
      ) : !visits.length ? (
        <div className="today-empty">
          <i>✓</i>
          <h2>No jobs scheduled</h2>
          <p>This day is clear. Schedule a visit or choose another day.</p>
          <button onClick={() => navigate("Schedule")}>Open Schedule</button>
        </div>
      ) : (
        <div className="today-layout">
          <aside className="today-route">
            <header>
              <span>
                <p>DAY ROUTE</p>
                <h2>
                  {visits.length} job{visits.length === 1 ? "" : "s"}
                </h2>
              </span>
              <button onClick={() => navigate("Schedule")}>Calendar</button>
            </header>
            {visits.map((visit, index) => (
              <button
                key={visit.id}
                className={`${selectedId === visit.id ? "active" : ""} ${visit.status}`}
                onClick={() => setSelectedId(visit.id)}
              >
                <i>{visit.status === "completed" ? "✓" : index + 1}</i>
                <span>
                  <time>
                    {formatCareDateTime(visit.scheduled_start, {
                      hour: "numeric",
                      minute: "2-digit",
                      hour12: true,
                    })}
                  </time>
                  <b>{memberName(visit)}</b>
                  <small>
                    {visit.title} · Year {visit.service_year || 1}, Visit{" "}
                    {visit.quarter}
                  </small>
                  <em>
                    {visit.properties?.address_line1 || "Property pending"}
                  </em>
                </span>
                <strong>{statusLabel(visit.status)}</strong>
              </button>
            ))}
          </aside>
          {selected && (
            <main className="today-job">
              <header>
                <div>
                  <p>SELECTED JOB</p>
                  <h2>{selected.title}</h2>
                  <span>
                    {memberName(selected)} · Year {selected.service_year || 1},
                    Visit {selected.quarter}
                  </span>
                </div>
                <span className={`today-status ${selected.status}`}>
                  {statusLabel(selected.status)}
                </span>
              </header>
              <div className="today-job-meta">
                <article>
                  <small>ARRIVAL</small>
                  <b>
                    {formatCareDateTime(selected.scheduled_start, {
                      hour: "numeric",
                      minute: "2-digit",
                      hour12: true,
                    })}{" "}
                    –{" "}
                    {selected.scheduled_end
                      ? formatCareDateTime(selected.scheduled_end, {
                          hour: "numeric",
                          minute: "2-digit",
                          hour12: true,
                        })
                      : "Open"}
                  </b>
                </article>
                <article>
                  <small>TECHNICIAN</small>
                  <b>{selected.technician_name || "Not assigned"}</b>
                </article>
                <article>
                  <small>PROPERTY</small>
                  <b>{address(selected) || "Property pending"}</b>
                </article>
              </div>
              <div className="today-actions">
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address(selected))}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  ↗ Directions
                </a>
                {selected.members?.phone && (
                  <a href={`tel:${selected.members.phone}`}>Call member</a>
                )}
                {["on_the_way", "in_progress", "completed"].includes(
                  selected.status,
                ) && (
                  <button
                    className="undo"
                    disabled={working}
                    onClick={() => setUndoing(true)}
                  >
                    ↶ Undo last status
                  </button>
                )}
                {!["on_the_way", "in_progress", "completed"].includes(
                  selected.status,
                ) && (
                  <button
                    disabled={working}
                    onClick={() => setStatus("on_the_way")}
                  >
                    On my way
                  </button>
                )}
                {selected.status === "on_the_way" && (
                  <button
                    disabled={working}
                    onClick={() => setStatus("in_progress")}
                  >
                    Start work
                  </button>
                )}
                {selected.status === "in_progress" && (
                  <button
                    className="complete"
                    disabled={working}
                    onClick={completeJob}
                  >
                    Complete job
                  </button>
                )}
                {selected.status === "completed" &&
                  !selected.report_published_at && (
                    <button
                      className="complete"
                      disabled={working}
                      onClick={() => void publishReport()}
                    >
                      Publish report to member
                    </button>
                  )}
              </div>
              {selected.properties?.access_notes && (
                <div className="today-access">
                  <i>⌂</i>
                  <span>
                    <b>Property access notes</b>
                    <p>{selected.properties.access_notes}</p>
                  </span>
                </div>
              )}
              {selected.preparation_instructions && (
                <div className="today-access">
                  <i>✓</i>
                  <span>
                    <b>Member preparation instructions</b>
                    <p>{selected.preparation_instructions}</p>
                  </span>
                </div>
              )}
              <section className="today-checklist">
                <header>
                  <div>
                    <p>WORK CHECKLIST</p>
                    <h3>What needs to be done</h3>
                  </div>
                  <strong>{progress}%</strong>
                </header>
                <div className="today-progress">
                  <i style={{ width: `${progress}%` }} />
                </div>
                {[...(selected.visit_services || [])]
                  .sort(
                    (a: any, b: any) =>
                      (a.sort_order || 0) - (b.sort_order || 0),
                  )
                  .map((service: any) => (
                    <div
                      className={`today-service-row ${service.completed ? "done" : ""}`}
                      key={service.id}
                    >
                      <button
                        className="today-service-check"
                        onClick={() => toggleService(service)}
                      >
                        <i>{service.completed ? "✓" : ""}</i>
                        <span>
                          <b>{service.service_name}</b>
                          <small>
                            {service.completed
                              ? "Completed"
                              : "Tap when complete"}
                          </small>
                        </span>
                      </button>
                      {!service.completed && (
                        <button
                          className="today-service-defer"
                          onClick={() => setDeferService(service)}
                        >
                          Move to another visit
                        </button>
                      )}
                    </div>
                  ))}
                {!selected.visit_services?.length && (
                  <p className="today-no-checklist">
                    No checklist has been created for this visit.
                  </p>
                )}
              </section>
              <section className="today-photos">
                <header>
                  <div>
                    <p>FIELD PHOTOS</p>
                    <h3>Document the work</h3>
                  </div>
                  <span>{selected.photos?.length || 0} uploaded</span>
                </header>
                <div>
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
                    placeholder="Optional note for these photos"
                    value={photoNote}
                    onChange={(e) => setPhotoNote(e.target.value)}
                  />
                  <label className={uploading ? "disabled" : ""}>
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
                  <div className="today-photo-tags">
                    {selected.photos.map((photo: any) => (
                      <span key={photo.id}>
                        <b>{statusLabel(photo.stage)}</b>
                        {photo.caption}
                      </span>
                    ))}
                  </div>
                )}
              </section>
              <footer>
                <button onClick={() => navigate("Visits")}>
                  Open full visit report →
                </button>
              </footer>
            </main>
          )}
        </div>
      )}
      {confirming && selected && (
        <div className="today-confirm-layer">
          <button
            className="today-confirm-backdrop"
            aria-label="Cancel completion"
            onClick={() => setConfirming(false)}
          />
          <section
            className="today-confirm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="unfinished-title"
          >
            <div className="today-confirm-icon">!</div>
            <p>CHECKLIST REVIEW</p>
            <h2 id="unfinished-title">Some work is still unchecked</h2>
            <span>
              Are you sure you want to complete this job? These services do not
              appear to be finished:
            </span>
            <ul>
              {selected.visit_services
                .filter((service: any) => !service.completed)
                .map((service: any) => (
                  <li key={service.id}>{service.service_name}</li>
                ))}
            </ul>
            <div>
              <button onClick={() => setConfirming(false)}>
                Go back to checklist
              </button>
              <button
                className="danger"
                disabled={working}
                onClick={() => {
                  setConfirming(false);
                  void setStatus("completed");
                }}
              >
                Complete anyway
              </button>
            </div>
          </section>
        </div>
      )}
      {undoing && selected && (
        <div className="today-confirm-layer">
          <button
            className="today-confirm-backdrop"
            aria-label="Keep current status"
            onClick={() => setUndoing(false)}
          />
          <section
            className="today-confirm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="undo-title"
          >
            <div className="today-confirm-icon undo-icon">↶</div>
            <p>REVERSE JOB STATUS</p>
            <h2 id="undo-title">
              Return to{" "}
              {selected.status === "completed"
                ? "Work in Progress"
                : selected.status === "in_progress"
                  ? "On the Way"
                  : "Confirmed"}
              ?
            </h2>
            <span>
              This corrects the job and member portal status. Any email already
              delivered cannot be recalled, and no new customer alert will be
              sent.
            </span>
            <div>
              <button onClick={() => setUndoing(false)}>
                Keep current status
              </button>
              <button
                className="undo-confirm"
                disabled={working}
                onClick={() => void undoStatus()}
              >
                {working ? "Reversing…" : "Yes, reverse status"}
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
    </section>
  );
}
