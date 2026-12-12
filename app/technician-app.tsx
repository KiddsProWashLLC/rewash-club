"use client";
// "My day" for a technician login. Shows only the visits and touch-ups
// assigned to them. Everything goes through the care_tech_* database
// functions, which check the job is theirs (see
// supabase/migrations/20261214100000_technician_logins.sql).
import { markStaffDevice } from "./staff-device";
import "./reschedule.css";
import "./technician-app.css";
import { RouteMove, RouteTools, routeKeyOf, useRoutePlan } from "./route-plan";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { Empty, StatusPill } from "./theme/ui";
import { formatCareDateTime } from "./local-date-time-input";
import { addDays, dayKeyOf, dayLabel, zonedIso } from "./schedule-helpers";
import { FALLBACK_BRAND, initials, useTenantBrandDom, type TenantBrand } from "./tenant-brand";

type Job = {
  kind: "visit" | "touchup" | "job";
  id: string;
  member_id: string;
  title: string;
  status: string;
  scheduled_start: string;
  scheduled_end: string | null;
  technician_note: string | null;
  preparation_instructions?: string | null;
  description?: string | null;
  report_published?: boolean;
  member: { first_name: string | null; last_name: string | null; phone: string | null };
  property: { address_line1: string | null; city: string | null; state: string | null; access_notes: string | null; gate_code?: string | null };
  services: { id: string; service_name: string; completed: boolean; sort_order: number | null }[];
  photos: { id: string; stage: string; caption: string | null }[];
  change_request: { id: string; suggested_day: string | null; reason: string | null } | null;
};
type Me = {
  technician_id: string;
  full_name: string;
  organization: { id: string; name: string; slug: string; program_name: string; logo_url: string | null; primary_color: string; accent_color: string };
};

const SELECTED_KEY = "rewash:tech-day";
const CLOSED = ["completed", "cancelled", "declined"];
const nameOf = (job: Job) => `${job.member.first_name || ""} ${job.member.last_name || ""}`.trim() || "Customer";
const addressOf = (job: Job) =>
  [job.property.address_line1, job.property.city, job.property.state].filter(Boolean).join(", ");
const timeOf = (value?: string | null) =>
  value ? formatCareDateTime(value, { hour: "numeric", minute: "2-digit", hour12: true }) : "";
const label = (status: string) => status.replaceAll("_", " ").replace(/\b\w/g, (x) => x.toUpperCase());
const keyOf = (job: Job) => `${job.kind}:${job.id}`;
const errorText = (error: any) =>
  String(error?.message || error || "Something went wrong.").replace(/^.*?ERROR:\s*/, "");

export default function TechnicianApp() {
  const today = dayKeyOf(new Date());
  const [me, setMe] = useState<Me | null>(null),
    [meChecked, setMeChecked] = useState(false),
    [day, setDay] = useState(() => {
      if (typeof window === "undefined") return today;
      const saved = sessionStorage.getItem(SELECTED_KEY);
      return saved && saved >= addDays(today, -14) ? saved : today;
    }),
    [jobs, setJobs] = useState<Job[]>([]),
    [loading, setLoading] = useState(true),
    [selected, setSelected] = useState(""),
    [working, setWorking] = useState(false),
    [toast, setToast] = useState(""),
    [sheet, setSheet] = useState<"" | "problem" | "move" | "complete">(""),
    [note, setNote] = useState(""),
    [noteDirty, setNoteDirty] = useState(false),
    [checkAll, setCheckAll] = useState(true),
    [photoStage, setPhotoStage] = useState("before"),
    [uploading, setUploading] = useState(false);

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(""), 3200);
  };
  const brand: TenantBrand = me
    ? { ...FALLBACK_BRAND, ...me.organization, support_email: null }
    : FALLBACK_BRAND;
  useTenantBrandDom(brand, Boolean(me));
  const myOrgId = me?.organization?.id;
  useEffect(() => markStaffDevice(myOrgId), [myOrgId]);

  useEffect(() => {
    void db.rpc("care_tech_me").then(({ data }) => {
      setMe((data as Me) || null);
      setMeChecked(true);
    });
  }, []);

  // The chosen day plus the following week.
  const load = async (keep?: string) => {
    setLoading(true);
    const { data, error } = await db.rpc("care_tech_jobs", {
      p_from: zonedIso(day, "00:00"),
      p_to: zonedIso(addDays(day, 8), "00:00"),
    });
    setLoading(false);
    if (error) return showToast("Your jobs could not be loaded. Pull down to refresh.");
    const rows = (data as Job[]) || [];
    setJobs(rows);
    const onDay = rows.filter((job) => dayKeyOf(job.scheduled_start) === day);
    const want = keep || selected;
    setSelected(rows.some((job) => keyOf(job) === want) ? want : onDay.find((j) => !CLOSED.includes(j.status)) ? keyOf(onDay.find((j) => !CLOSED.includes(j.status))!) : onDay[0] ? keyOf(onDay[0]) : "");
  };
  useEffect(() => {
    if (!me) return;
    sessionStorage.setItem(SELECTED_KEY, day);
    void load();
  }, [day, me?.technician_id]);

  const dayJobs = useMemo(
      () => jobs.filter((job) => dayKeyOf(job.scheduled_start) === day).map((job) => ({ ...job, address: addressOf(job) })),
      [jobs, day],
    ),
    laterJobs = jobs.filter((job) => dayKeyOf(job.scheduled_start) > day),
    job = jobs.find((x) => keyOf(x) === selected);
  // The order this technician drives today's stops (saved per day).
  const plan = useRoutePlan({ day, routeKey: me ? routeKeyOf(me.full_name) : null, stops: dayJobs, tech: true });
  // On a phone the job sits below the list, so bring it into view when picked.
  const pickJob = (key: string) => {
    setSelected(key);
    if (window.matchMedia("(max-width: 860px)").matches)
      setTimeout(() => document.querySelector(".tech-job")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  useEffect(() => {
    setNote(job?.technician_note || "");
    setNoteDirty(false);
    setSheet("");
  }, [selected]);
  const done = dayJobs.filter((x) => x.status === "completed").length;
  const progress = useMemo(() => {
    if (!job?.services.length) return 0;
    return Math.round((job.services.filter((s) => s.completed).length / job.services.length) * 100);
  }, [job]);

  if (!meChecked) return <div className="ds-auth-state ds-loading-screen" role="status"><span className="ds-spinner" /><p>Loading your day…</p></div>;
  if (!me)
    return (
      <main className="ds-auth-state">
        <div className="ds-auth-card">
          <span className="ds-auth-tag ds-auth-tag-bad">No access</span>
          <h2>This technician login is turned off.</h2>
          <p className="ds-auth-sub">Ask the office to turn it back on, or to send you a new invite.</p>
          <button className="ds-auth-secondary" onClick={() => db.auth.signOut()}>Sign out</button>
        </div>
      </main>
    );

  const patch = (changes: Partial<Job>) =>
    setJobs((rows) => rows.map((row) => (job && keyOf(row) === keyOf(job) ? { ...row, ...changes } : row)));

  const setStatus = async (status: string) => {
    if (!job) return;
    setWorking(true);
    const { error } = await db.rpc("care_tech_set_status", { p_kind: job.kind, p_id: job.id, p_status: status });
    if (error) {
      setWorking(false);
      return showToast(errorText(error));
    }
    patch({ status });
    let delivery = "";
    if (job.kind === "visit") {
      const { data, error: sendError } = await db.functions.invoke("send-visit-status-email", {
        body: { visit_id: job.id, status, origin: window.location.origin },
      });
      delivery = data?.error || sendError?.message || "";
    } else if (job.kind === "job" && (status === "on_the_way" || status === "completed")) {
      const { data, error: sendError } = await db.functions.invoke("sales-send", { body: { action: "job_status", job_id: job.id, status } });
      delivery = data?.error || sendError?.message || "";
    }
    setWorking(false);
    const what = status === "on_the_way" ? "On my way" : status === "in_progress" ? "Started" : "Completed";
    showToast(delivery ? `${what} saved. The customer text/email didn't send, so the office will follow up.` : status === "completed" ? "Job completed. The office has been told." : job.kind === "touchup" ? `${what} saved. ${nameOf(job).split(" ")[0]} sees it in their portal.` : `${what}. ${nameOf(job).split(" ")[0]} has been told.`);
  };

  // Finish from an earlier step (forgot On my way / Start work). The skipped
  // steps send nothing, so the customer only gets the "done" alert.
  const skipping = Boolean(job && !["in_progress", ...CLOSED].includes(job.status));
  const complete = () => {
    if (!job) return;
    if (job.services.some((s) => !s.completed) || noteDirty || skipping) {
      setCheckAll(skipping);
      return setSheet("complete");
    }
    void setStatus("completed");
  };
  const finish = async () => {
    if (!job) return;
    if (noteDirty && !(await saveNote())) return;
    setSheet("");
    const open = job.services.filter((s) => !s.completed);
    if (checkAll && open.length) {
      if (job.kind === "visit") {
        setWorking(true);
        for (const s of open) {
          const { error } = await db.rpc("care_tech_toggle_service", { p_service_id: s.id, p_completed: true });
          if (error) {
            setWorking(false);
            return showToast(errorText(error));
          }
        }
      }
      patch({ services: job.services.map((s) => ({ ...s, completed: true })) });
    }
    void setStatus("completed");
  };

  const toggle = async (service: Job["services"][number]) => {
    if (!job) return;
    const next = !service.completed,
      before = job.services;
    // One-time job lists are a ticking aid on this phone only (they have no saved checklist).
    if (job.kind === "job") {
      patch({ services: job.services.map((s) => (s.service_name === service.service_name ? { ...s, completed: next } : s)) });
      return;
    }
    patch({ services: job.services.map((s) => (s.id === service.id ? { ...s, completed: next } : s)) });
    const { error } = await db.rpc("care_tech_toggle_service", { p_service_id: service.id, p_completed: next });
    if (error) {
      patch({ services: before });
      showToast(errorText(error));
    }
  };

  const saveNote = async () => {
    if (!job) return false;
    setWorking(true);
    const { error } = await db.rpc("care_tech_save_note", { p_kind: job.kind, p_id: job.id, p_note: note });
    setWorking(false);
    if (error) {
      showToast(errorText(error));
      return false;
    }
    patch({ technician_note: note.trim() || null });
    setNoteDirty(false);
    showToast("Note saved.");
    return true;
  };

  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!job || !files.length) return;
    if (files.some((file) => file.size > 25 * 1024 * 1024)) return showToast("Each photo must be smaller than 25 MB.");
    setUploading(true);
    let added = 0,
      firstError = "";
    const fresh: Job["photos"] = [];
    for (const [index, file] of files.entries()) {
      const path = `${job.member_id}/${job.id}/${Date.now()}-${index}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "-")}`;
      const { error } = await db.storage.from("care-photos").upload(path, file);
      if (error) {
        firstError ||= error.message;
        continue;
      }
      const { data: id, error: recordError } = await db.rpc("care_tech_add_photo", {
        p_kind: job.kind,
        p_id: job.id,
        p_storage_path: path,
        p_stage: photoStage,
        p_caption: "",
      });
      if (recordError) firstError ||= errorText(recordError);
      else {
        added++;
        fresh.push({ id: String(id), stage: photoStage, caption: `${label(photoStage)} service photo` });
      }
    }
    setUploading(false);
    if (added) patch({ photos: [...job.photos, ...fresh] });
    showToast(added ? `${added} ${photoStage} photo${added === 1 ? "" : "s"} added.` : `Photos could not be added${firstError ? `: ${firstError}` : "."}`);
  };

  const isToday = day === today;
  return (
    <main className="app-shell tech-shell">
      <section className="content">
        <header className="topbar ds-topbar tech-top">
          <div className="tech-brand">
            {me.organization.logo_url ? <img src={me.organization.logo_url} alt="" /> : <div className="ds-brand-mark">{initials(me.organization.name)}</div>}
            <span>
              <strong>{me.organization.name}</strong>
              <small>{me.full_name}</small>
            </span>
          </div>
          <button className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => db.auth.signOut()}>
            <Icon name="signout" size={16} /> Sign out
          </button>
        </header>
        <div className="page tech-page">
          <div className="tech-head">
            <div>
              <h1>{isToday ? "My day" : dayLabel(day, "long")}</h1>
              <p>
                {isToday ? `${dayLabel(day, "long")} · ` : ""}
                {dayJobs.length ? `${done} of ${dayJobs.length} done` : "No jobs"}
              </p>
            </div>
            <div className="ds-day-picker">
              <button className="ds-btn ds-btn-sm" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">
                <Icon name="back" size={16} />
              </button>
              <button className="ds-btn ds-btn-sm" disabled={isToday} onClick={() => setDay(today)}>
                Today
              </button>
              <button className="ds-btn ds-btn-sm" onClick={() => setDay(addDays(day, 1))} aria-label="Next day">
                <Icon name="chevron" size={16} />
              </button>
            </div>
          </div>

          {loading && !jobs.length ? (
            <section className="ds-card"><Empty>Loading your jobs…</Empty></section>
          ) : (
            <div className="tech-grid">
              <section className="ds-card tech-route" aria-label="Jobs">
                <div className="ds-card-head">
                  <h2>{isToday ? "Today" : dayLabel(day)}</h2>
                  <span className="ds-card-meta">{dayJobs.length} job{dayJobs.length === 1 ? "" : "s"}</span>
                </div>
                {dayJobs.length > 0 && <RouteTools plan={plan} />}
                {dayJobs.length ? (
                  <div className="ds-list">
                    {plan.ordered.map((x, index) => (
                      <div key={keyOf(x)} className={`route-row ${plan.reordering ? "is-reordering" : ""}`}>
                        <JobPick job={x} index={index} active={selected === keyOf(x)} pick={() => pickJob(keyOf(x))} />
                        {plan.reordering && <RouteMove plan={plan} stop={x} index={index} count={plan.ordered.length} />}
                      </div>
                    ))}
                  </div>
                ) : (
                  <Empty>Nothing assigned to you {isToday ? "today" : "this day"}.</Empty>
                )}
                <div className="ds-card-head tech-week-head">
                  <h2>Coming up</h2>
                  <span className="ds-card-meta">Next 7 days</span>
                </div>
                {laterJobs.length ? (
                  <div className="ds-list">
                    {laterJobs.map((x) => (
                      <JobPick key={keyOf(x)} job={x} active={selected === keyOf(x)} showDay pick={() => pickJob(keyOf(x))} />
                    ))}
                  </div>
                ) : (
                  <Empty>Nothing else assigned this week.</Empty>
                )}
              </section>

              {job && (
                <section className="ds-card tech-job" aria-label="Selected job">
                  <div className="ds-job-head">
                    <div>
                      <h2>
                        {nameOf(job)} <span>· {job.kind === "touchup" ? `Touch-up: ${job.title}` : job.kind === "job" ? `One-time: ${job.title}` : job.title}</span>
                      </h2>
                      <p>
                        {dayLabel(dayKeyOf(job.scheduled_start))} · {timeOf(job.scheduled_start)}
                        {job.scheduled_end ? ` – ${timeOf(job.scheduled_end)}` : ""}
                      </p>
                      <p>{addressOf(job) || "Address not on file"}</p>
                    </div>
                    <StatusPill status={job.status} />
                  </div>
                  {job.change_request && (
                    <div className="ds-callout tech-pending">
                      <Icon name="calendar" size={16} />
                      <div>
                        <b>Waiting on the office</b>
                        <p>
                          You asked to move this{job.change_request.suggested_day ? ` to ${dayLabel(job.change_request.suggested_day, "long")}` : ""}. The customer hasn&apos;t been told yet.
                        </p>
                      </div>
                    </div>
                  )}
                  <div className="ds-job-actions tech-actions">
                    {!["on_the_way", "in_progress", ...CLOSED].includes(job.status) && (
                      <button className="ds-btn ds-btn-primary" disabled={working} onClick={() => setStatus("on_the_way")}>
                        On my way
                      </button>
                    )}
                    {job.status === "on_the_way" && (
                      <button className="ds-btn ds-btn-primary" disabled={working} onClick={() => setStatus("in_progress")}>
                        Start work
                      </button>
                    )}
                    {job.status === "in_progress" && (
                      <button className="ds-btn ds-btn-primary ds-btn-ok" disabled={working} onClick={complete}>
                        <Icon name="check" size={16} /> Complete job
                      </button>
                    )}
                    {skipping && (
                      <button className="ds-btn ds-btn-finish" disabled={working} onClick={complete}>
                        <Icon name="check" size={16} /> Finish job
                      </button>
                    )}
                    {addressOf(job) && (
                      <a className="ds-btn" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addressOf(job))}`} target="_blank" rel="noreferrer">
                        Directions
                      </a>
                    )}
                    {job.member.phone && (
                      <a className="ds-btn" href={`tel:${job.member.phone}`}>
                        Call
                      </a>
                    )}
                    {!CLOSED.includes(job.status) && job.status !== "in_progress" && (
                      <button className="ds-btn ds-btn-ghost" onClick={() => setSheet("move")}>
                        Can&apos;t make it
                      </button>
                    )}
                    <button className="ds-btn ds-btn-ghost" onClick={() => setSheet("problem")}>
                      <Icon name="alert" size={16} /> Flag a problem
                    </button>
                  </div>

                  {(job.property.access_notes || job.property.gate_code || job.preparation_instructions || job.description) && (
                    <div className="ds-callouts">
                      {(job.property.access_notes || job.property.gate_code) && (
                        <div className="ds-callout">
                          <Icon name="home" size={16} />
                          <div>
                            <b>Access notes</b>
                            {job.property.gate_code && (
                              <p>
                                Gate code: <span className="cp-gate">{job.property.gate_code}</span>
                              </p>
                            )}
                            {job.property.access_notes && <p>{job.property.access_notes}</p>}
                          </div>
                        </div>
                      )}
                      {job.preparation_instructions && (
                        <div className="ds-callout">
                          <Icon name="alert" size={16} />
                          <div>
                            <b>Customer preparation</b>
                            <p>{job.preparation_instructions}</p>
                          </div>
                        </div>
                      )}
                      {job.description && (
                        <div className="ds-callout">
                          <Icon name="wrench" size={16} />
                          <div>
                            <b>{job.kind === "job" ? "Notes from the office" : "What the customer reported"}</b>
                            <p>{job.description}</p>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {job.kind !== "touchup" && (
                    <div className="ds-job-section">
                      <div className="ds-job-section-head">
                        <h3>{job.kind === "job" ? "Work to do" : "Checklist"}</h3>
                        <span className="ds-card-meta">{progress}% done</span>
                      </div>
                      <div className="ds-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                        <i style={{ width: `${progress}%` }} />
                      </div>
                      <div className="ds-task-list">
                        {job.services.map((service) => (
                          <div className={`ds-task ${service.completed ? "done" : ""}`} key={service.id || service.service_name}>
                            <button className="ds-task-check" aria-pressed={service.completed} disabled={CLOSED.includes(job.status)} onClick={() => toggle(service)}>
                              <span className="ds-tick">{service.completed && <Icon name="check" size={14} />}</span>
                              <b>{service.service_name}</b>
                            </button>
                          </div>
                        ))}
                        {!job.services.length && <p className="ds-note">No checklist on this {job.kind === "job" ? "job" : "visit"}.</p>}
                      </div>
                    </div>
                  )}

                  <div className="ds-job-section">
                    <div className="ds-job-section-head">
                      <h3>Photos</h3>
                      <span className="ds-card-meta">{job.photos.length} added</span>
                    </div>
                    <div className="ds-photo-row tech-photo-row">
                      <div className="ds-seg" role="radiogroup" aria-label="Photo type">
                        {["before", "after", "other"].map((stage) => (
                          <button key={stage} role="radio" aria-checked={photoStage === stage} className={photoStage === stage ? "active" : ""} onClick={() => setPhotoStage(stage)}>
                            {label(stage)}
                          </button>
                        ))}
                      </div>
                      <label className={`ds-btn ds-btn-primary ds-file-btn ${uploading ? "is-disabled" : ""}`}>
                        <Icon name="photo" size={16} />
                        {uploading ? "Uploading…" : `Add ${photoStage} photos`}
                        <input type="file" accept="image/*,.heic,.heif" multiple disabled={uploading} onChange={upload} />
                      </label>
                    </div>
                    {job.photos.length > 0 && (
                      <div className="ds-chips">
                        {job.photos.map((photo) => (
                          <span className="ds-chip" key={photo.id}>
                            <b>{label(photo.stage)}</b> {photo.caption}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="ds-job-section">
                    <div className="ds-job-section-head">
                      <h3>{job.kind === "visit" ? "Note for the report" : "Note for the office"}</h3>
                      {job.kind === "visit" && <span className="ds-card-meta">The office reviews it before the customer sees it</span>}
                    </div>
                    <textarea
                      className="tech-note"
                      rows={4}
                      value={note}
                      disabled={job.kind === "visit" && job.report_published}
                      placeholder={job.kind === "visit" ? "What you did, anything to keep an eye on" : "What you found and did"}
                      onChange={(e) => {
                        setNote(e.target.value);
                        setNoteDirty(true);
                      }}
                    />
                    <div className="ds-form-actions">
                      <button className="ds-btn" disabled={working || !noteDirty} onClick={() => void saveNote()}>
                        Save note
                      </button>
                    </div>
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </section>

      {job && sheet === "problem" && <ProblemSheet job={job} close={() => setSheet("")} showToast={showToast} />}
      {job && sheet === "move" && (
        <MoveSheet
          job={job}
          today={today}
          close={() => setSheet("")}
          showToast={showToast}
          saved={(request) => {
            patch({ change_request: request });
            setSheet("");
          }}
        />
      )}
      {job && sheet === "complete" && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Back to the job" onClick={() => setSheet("")} />
          <section className="ds-modal" role="dialog" aria-modal="true" aria-labelledby="tech-complete-title">
            <h2 id="tech-complete-title">{skipping ? "Finish this job now?" : "Complete this job?"}</h2>
            {skipping && (
              <p>
                This skips On my way and Start work. {nameOf(job).split(" ")[0]} only gets the &ldquo;job done&rdquo; alert, with no late &ldquo;on my way&rdquo; text.
              </p>
            )}
            {job.services.some((s) => !s.completed) && (
              <>
                <p>These aren&apos;t checked off yet:</p>
                <ul>
                  {job.services.filter((s) => !s.completed).map((s) => (
                    <li key={s.id || s.service_name}>{s.service_name}</li>
                  ))}
                </ul>
                <label className="ds-check">
                  <input type="checkbox" checked={checkAll} onChange={(e) => setCheckAll(e.target.checked)} />
                  Check them all off as done
                </label>
              </>
            )}
            {noteDirty && <p>Your note will be saved first.</p>}
            <div className="ds-form-actions">
              <button className="ds-btn" onClick={() => setSheet("")}>
                Back to the job
              </button>
              <button
                className="ds-btn ds-btn-primary"
                disabled={working}
                onClick={() => void finish()}
              >
                {skipping ? "Finish job" : "Complete job"}
              </button>
            </div>
          </section>
        </div>
      )}
      {toast && (
        <div className="toast" role="status" aria-live="polite">
          <Icon name="check" size={16} />
          {toast}
        </div>
      )}
    </main>
  );
}

function JobPick({ job, index, active, showDay, pick }: { job: Job; index?: number; active: boolean; showDay?: boolean; pick: () => void }) {
  return (
    <button className={`ds-route-pick ${active ? "active" : ""}`} aria-current={active ? "true" : undefined} onClick={pick}>
      <span className={`ds-step ${job.status === "completed" ? "done" : ""}`}>
        {job.status === "completed" ? <Icon name="check" size={14} /> : index === undefined ? <Icon name="calendar" size={14} /> : index + 1}
      </span>
      <span className="ds-item-body">
        <small className="ds-time">
          {showDay ? `${dayLabel(dayKeyOf(job.scheduled_start))} · ` : ""}
          {timeOf(job.scheduled_start)}
        </small>
        <b>{nameOf(job)}</b>
        <small>
          {job.kind === "touchup" ? `Touch-up: ${job.title}` : job.kind === "job" ? `One-time: ${job.title}` : job.title} · {job.property.address_line1 || "Address not on file"}
        </small>
      </span>
      {job.change_request ? <StatusPill status="pending" label="Move asked" tone="warn" /> : <StatusPill status={job.status} />}
    </button>
  );
}

function Sheet({ title, children, close }: { title: string; children: React.ReactNode; close: () => void }) {
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={close} />
      <section className="ds-modal tech-sheet" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </section>
    </div>
  );
}

function ProblemSheet({ job, close, showToast }: { job: Job; close: () => void; showToast: (s: string) => void }) {
  const [text, setText] = useState(""),
    [saving, setSaving] = useState(false);
  const send = async () => {
    if (!text.trim()) return showToast("Describe the problem first.");
    setSaving(true);
    const { error } = await db.rpc("care_tech_flag_problem", { p_kind: job.kind, p_id: job.id, p_message: text });
    setSaving(false);
    if (error) return showToast(errorText(error));
    showToast("The office has been alerted.");
    close();
  };
  return (
    <Sheet title="Flag a problem" close={close}>
      <p>The office gets an alert right away. The customer isn&apos;t told.</p>
      <div className="tech-quick">
        {["Gate locked / can't get in", "Customer asked us to come back", "Damage found before we started", "Need more time or another tech", "Equipment problem"].map((quick) => (
          <button key={quick} className="ds-btn ds-btn-sm" onClick={() => setText((t) => (t ? `${t} ${quick}.` : `${quick}.`))}>
            {quick}
          </button>
        ))}
      </div>
      <textarea className="tech-note" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="What's going on?" />
      <div className="ds-form-actions">
        <button className="ds-btn" onClick={close}>
          Cancel
        </button>
        <button className="ds-btn ds-btn-primary" disabled={saving} onClick={() => void send()}>
          {saving ? "Sending…" : "Alert the office"}
        </button>
      </div>
    </Sheet>
  );
}

function MoveSheet({ job, today, close, showToast, saved }: { job: Job; today: string; close: () => void; showToast: (s: string) => void; saved: (r: Job["change_request"]) => void }) {
  const [suggested, setSuggested] = useState(job.change_request?.suggested_day || ""),
    [reason, setReason] = useState(job.change_request?.reason || ""),
    [saving, setSaving] = useState(false);
  const days = Array.from({ length: 10 }, (_, i) => addDays(today, i + 1)).filter((d) => new Date(`${d}T12:00:00Z`).getUTCDay() !== 0).slice(0, 6);
  const send = async () => {
    setSaving(true);
    const { data, error } = await db.rpc("care_tech_request_reschedule", {
      p_kind: job.kind,
      p_id: job.id,
      p_suggested_day: suggested || null,
      p_reason: reason,
    });
    setSaving(false);
    if (error) return showToast(errorText(error));
    showToast("Sent to the office. They'll pick the new day and tell the customer.");
    saved({ id: String(data), suggested_day: suggested || null, reason: reason || null });
  };
  return (
    <Sheet title="Can't make it" close={close}>
      <p>
        Suggest another day for {nameOf(job)}. Nothing changes for the customer until the office approves it.
      </p>
      <div className="tech-days" role="listbox" aria-label="Suggested day">
        {days.map((d) => (
          <button key={d} role="option" aria-selected={suggested === d} className={`rs-day ${suggested === d ? "active" : ""}`} onClick={() => setSuggested(suggested === d ? "" : d)}>
            <small>{dayLabel(d).split(",")[0]}</small>
            <b>{Number(d.slice(8))}</b>
          </button>
        ))}
      </div>
      <label className="ds-field">
        Or pick a date
        <input type="date" min={today} value={suggested} onChange={(e) => setSuggested(e.target.value)} />
      </label>
      <label className="ds-field">
        Why? (optional)
        <textarea className="tech-note" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Truck in the shop, rain, running behind…" />
      </label>
      <div className="ds-form-actions">
        <button className="ds-btn" onClick={close}>
          Cancel
        </button>
        <button className="ds-btn ds-btn-primary" disabled={saving} onClick={() => void send()}>
          {saving ? "Sending…" : suggested ? `Ask to move to ${dayLabel(suggested)}` : "Ask the office to move it"}
        </button>
      </div>
    </Sheet>
  );
}
