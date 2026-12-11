"use client";
// Member portal pieces that give members a reason to open the app (Dec 2026):
// - LiveStatus: "Jonathan is on the way" while a visit or touch-up is live.
// - NextVisitCard: countdown, technician, services, change-date request.
// - PlanValueCard: what this year's work would cost as one-time jobs.
// - BeforeAfter / LatestBeforeAfterCard: drag to compare before and after.
// - PlanRequestDrawer + ManagePlan: move or skip a visit, pause instead of
//   cancel. These send a request to the company (member_plan_requests);
//   nothing changes on the plan until the team does it.
// - MemberQuickActions: the round + (same spot as the admin app's).
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon, type IconName } from "./theme/icons";
import { initials } from "./tenant-brand";
import DrawerBack from "./drawer-back";
import PhotoLightbox from "./photo-lightbox";
import { formatCareDateTime } from "./local-date-time-input";
import { countdown, latestPair, photoTimeline, planValue, shortName, type PhotoGroup, type PriceRow } from "./member-engage-math";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- rows straight from Supabase
type Row = Record<string, any>;

const when = (d: string, options: Intl.DateTimeFormatOptions) => formatCareDateTime(d, options);
const money = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
const LIVE = ["on_the_way", "in_progress"];

/* ---------- Live status ---------- */

export function LiveStatus({ visits, touchups, openVisit }: { visits: Row[]; touchups: Row[]; openVisit: (v: Row) => void }) {
  const items: Row[] = [...visits.map((v) => ({ ...v, kind: "visit" })), ...touchups.map((t) => ({ ...t, kind: "touchup", technician_name: t.assigned_staff_name, title: t.issue_type }))];
  const live = items.find((x) => LIVE.includes(x.status));
  if (!live) return null;
  const tech = shortName(live.technician_name) || "Your technician";
  const onWay = live.status === "on_the_way";
  return (
    <button className={`mp-live ${onWay ? "is-way" : "is-work"}`} onClick={() => live.kind === "visit" && openVisit(live)}>
      <span className="mp-live-dot" aria-hidden="true" />
      <span className="mp-live-text">
        <b>{onWay ? `${tech} is on the way` : `${tech} is working on your home`}</b>
        <small>{live.kind === "touchup" ? `Touch-up: ${live.title}` : live.title}</small>
      </span>
      {live.kind === "visit" && <Icon name="chevron" size={16} />}
    </button>
  );
}

/* ---------- Next visit ---------- */

export function NextVisitCard({ upcoming, missed, openVisit, changeDate }: { upcoming: Row; missed: boolean; openVisit: (v: Row) => void; changeDate: (v: Row) => void }) {
  const cd = countdown(upcoming.scheduled_start);
  const services: Row[] = upcoming.visit_services || [];
  const tech = upcoming.technician_name;
  const live = LIVE.includes(upcoming.status);
  const activate = (event: React.KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openVisit(upcoming);
    }
  };
  return (
    <div className="mp-next" role="link" tabIndex={0} onClick={() => openVisit(upcoming)} onKeyDown={activate}>
      <div className="mp-next-row">
        <div className="mp-next-main">
          <span className="mp-next-tag">
            {missed ? "Needs a new date" : live ? (upcoming.status === "on_the_way" ? "On the way now" : "Happening now") : "Your next visit"} · Visit {upcoming.quarter}
          </span>
          <h2>{upcoming.scheduled_start ? when(upcoming.scheduled_start, { weekday: "long", month: "long", day: "numeric" }) : "Date coming soon"}</h2>
          <p>
            {upcoming.title}
            {upcoming.scheduled_start ? ` · ${when(upcoming.scheduled_start, { hour: "numeric", minute: "2-digit", hour12: true })}` : ""}
          </p>
        </div>
        {cd && !missed && cd.days >= 0 && (
          <div className="mp-countdown" aria-label={cd.label}>
            <b>{cd.big}</b>
            {cd.unit && <small>{cd.unit}</small>}
          </div>
        )}
      </div>
      {services.length > 0 && (
        <ul>
          {services.map((s) => (
            <li key={s.id}>
              <Icon name={s.approval_status === "pending" ? "alert" : "check"} size={14} />
              {s.service_name}
              {s.approval_status === "pending" ? " (waiting for your approval)" : ""}
            </li>
          ))}
        </ul>
      )}
      <div className="mp-next-foot">
        <span className="mp-next-tech">
          <span className="mp-next-avatar">{tech ? initials(tech) : <Icon name="user" size={16} />}</span>
          <span>
            <small>Your technician</small>
            <b>{tech ? shortName(tech) : "Assigned closer to the day"}</b>
          </span>
        </span>
        <span className="mp-next-actions">
          {!live && (
            <button
              className="mp-next-ghost"
              onClick={(event) => {
                event.stopPropagation();
                changeDate(upcoming);
              }}
            >
              <Icon name="calendar" size={16} /> {missed ? "Pick a new date" : "Change date"}
            </button>
          )}
          <button
            onClick={(event) => {
              event.stopPropagation();
              openVisit(upcoming);
            }}
          >
            View visit <Icon name="chevron" size={16} />
          </button>
        </span>
      </div>
    </div>
  );
}

/* ---------- Plan value / savings ---------- */

export function PlanValueCard({ memberId, visits, touchups, agreement, go }: { memberId: string; visits: Row[]; touchups: Row[]; agreement: Row | null; go: (p: string) => void }) {
  const [prices, setPrices] = useState<PriceRow[] | null>(null);
  useEffect(() => {
    let live = true;
    void db.rpc("care_member_price_list", { p_member_id: memberId }).then(({ data, error }) => {
      if (live) setPrices(error ? [] : ((data as PriceRow[]) || []));
    });
    return () => {
      live = false;
    };
  }, [memberId]);
  const v = useMemo(() => planValue({ visits, touchups, prices: prices || [], agreement }), [visits, touchups, prices, agreement]);
  if (prices === null) return null;
  const hasValue = v.valueCents > 0;
  const saving = v.savingsCents > 0;
  return (
    <section className="ds-card mp-value">
      <div className="mp-value-top">
        <span className="ds-icon-tile mp-tile-ok"><Icon name="sparkle" size={18} /></span>
        <span className="ds-item-body">
          <small>{saving ? "You've saved this year" : hasValue ? "Work done this year" : "Your plan this year"}</small>
          <b className="mp-value-big">{saving ? money(v.savingsCents) : hasValue ? money(v.valueCents) : v.visitsDone ? `${v.visitsDone} visit${v.visitsDone === 1 ? "" : "s"}` : "Just getting started"}</b>
        </span>
      </div>
      {hasValue ? (
        <>
          <div className="mp-value-bars" aria-hidden="true">
            <span className="mp-value-bar"><i style={{ width: "100%" }} /><em>At one-time prices</em><b>{money(v.valueCents)}</b></span>
            {v.paidCents != null && (
              <span className="mp-value-bar is-paid">
                <i style={{ width: `${Math.max(4, Math.min(100, (v.paidCents / Math.max(1, v.valueCents)) * 100))}%` }} />
                <em>On your plan</em>
                <b>{money(v.paidCents)}</b>
              </span>
            )}
          </div>
          <p className="ds-note">
            {v.servicesDone} service{v.servicesDone === 1 ? "" : "s"} over {v.visitsDone} visit{v.visitsDone === 1 ? "" : "s"}
            {v.touchupsDone ? `, plus ${v.touchupsDone} touch-up${v.touchupsDone === 1 ? "" : "s"}` : ""} in the last 12 months, priced at our one-time rates.
          </p>
        </>
      ) : (
        <p className="ds-note">After each visit, this shows what the work would have cost as a one-time job, so you can see what your plan saves you.</p>
      )}
      <button className="ds-link" onClick={() => go("Visits")}>
        See your visits <Icon name="chevron" size={14} />
      </button>
    </section>
  );
}

/* ---------- Before and after ---------- */

function useSignedUrl(path?: string) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!path) return;
    let live = true;
    void db.storage
      .from("care-photos")
      .createSignedUrl(path, 3600)
      .then(({ data }) => live && setUrl(data?.signedUrl || ""));
    return () => {
      live = false;
    };
  }, [path]);
  return url;
}

export function BeforeAfter({ before, after, label }: { before: Row; after: Row; label: string }) {
  const b = useSignedUrl(before.storage_path),
    a = useSignedUrl(after.storage_path),
    [pos, setPos] = useState(50);
  return (
    <div className="mp-compare" style={{ "--pos": `${pos}%` } as React.CSSProperties}>
      {a ? <img className="mp-compare-after" src={a} alt={`After: ${label}`} /> : <div className="mp-compare-after" />}
      {b ? <img className="mp-compare-before" src={b} alt={`Before: ${label}`} /> : <div className="mp-compare-before" />}
      <span className="mp-compare-line" aria-hidden="true"><span><Icon name="back" size={14} /><Icon name="chevron" size={14} /></span></span>
      <span className="mp-compare-tag is-before">Before</span>
      <span className="mp-compare-tag is-after">After</span>
      <input
        type="range"
        min={0}
        max={100}
        value={pos}
        aria-label="Drag to compare before and after"
        onChange={(event) => setPos(Number(event.target.value))}
      />
    </div>
  );
}

export function LatestBeforeAfterCard({ photos, visits, touchups, go }: { photos: Row[]; visits: Row[]; touchups: Row[]; go: (p: string) => void }) {
  const pair = useMemo(() => latestPair(photoTimeline(photos, visits, touchups)), [photos, visits, touchups]);
  if (!pair) return null;
  return (
    <section className="ds-card mp-ba-card">
      <div className="ds-card-head">
        <h2>Latest before and after</h2>
        <span className="ds-card-meta">{pair.subtitle}</span>
        <div className="ds-card-actions">
          <button className="ds-link" onClick={() => go("Photos")}>All photos <Icon name="chevron" size={14} /></button>
        </div>
      </div>
      <div className="ds-card-body">
        <BeforeAfter before={pair.before[0]} after={pair.after[0]} label={pair.title} />
      </div>
    </section>
  );
}

function Thumb({ photo, group }: { photo: Row; group: PhotoGroup }) {
  const url = useSignedUrl(photo.storage_path),
    [open, setOpen] = useState(false),
    [download, setDownload] = useState("");
  const caption = photo.caption || `${photo.stage === "before" ? "Before" : photo.stage === "after" ? "After" : "Service"} photo`;
  const meta = `${photo.stage || "other"} · ${group.subtitle || when(photo.created_at, { month: "short", day: "numeric", year: "numeric" })}`;
  const show = async () => {
    setOpen(true);
    if (!download) {
      const { data } = await db.storage.from("care-photos").createSignedUrl(photo.storage_path, 3600, { download: true });
      setDownload(data?.signedUrl || "");
    }
  };
  return (
    <>
      <figure className="ds-photo">
        {url ? (
          <button className="ds-photo-open" onClick={show} aria-label={`View full photo: ${caption}`}>
            <img src={url} alt={caption} />
          </button>
        ) : (
          <div className="ds-photo-open" style={{ aspectRatio: "4 / 3" }} />
        )}
        <figcaption><span><b>{caption}</b><small>{meta}</small></span></figcaption>
      </figure>
      {open && url && <PhotoLightbox url={url} downloadUrl={download || url} caption={caption} meta={meta} close={() => setOpen(false)} />}
    </>
  );
}

/** Photos page: a timeline of the home, newest visit first. */
export function PhotoTimeline({ photos, visits, touchups }: { photos: Row[]; visits: Row[]; touchups: Row[] }) {
  const groups = useMemo(() => photoTimeline(photos, visits, touchups), [photos, visits, touchups]);
  return (
    <div className="mp-timeline">
      {groups.map((g) => {
        const pair = g.before.length && g.after.length;
        const rest = pair ? [...g.before.slice(1), ...g.after.slice(1), ...g.other] : [...g.before, ...g.after, ...g.other];
        return (
          <section className="ds-card mp-timeline-item" key={g.key}>
            <span className="mp-timeline-dot" aria-hidden="true" />
            <div className="ds-card-head">
              <h2>{g.title}</h2>
              <span className="ds-card-meta">{g.subtitle}</span>
            </div>
            <div className="ds-card-body">
              {pair ? <BeforeAfter before={g.before[0]} after={g.after[0]} label={g.title} /> : null}
              {rest.length > 0 && (
                <div className="ds-photo-grid" style={pair ? { marginTop: 14 } : undefined}>
                  {rest.map((p) => <Thumb key={p.id} photo={p} group={g} />)}
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/* ---------- Requests: move, skip, pause, cancel ---------- */

export type RequestKind = "reschedule" | "skip" | "pause" | "cancel";

const CANCEL_REASONS = ["Moving away", "Too expensive right now", "Not using it enough", "Not happy with the service", "Doing it myself", "Something else"];

const KIND_TEXT: Record<RequestKind, { title: string; sent: string }> = {
  reschedule: { title: "Change your visit date", sent: "Got it. Your team will text you a new time." },
  skip: { title: "Skip a visit", sent: "Skip request sent. Your team will confirm." },
  pause: { title: "Pause your plan", sent: "Pause request sent. Your team will confirm the dates." },
  cancel: { title: "Cancel your plan", sent: "Request sent. Your team will reach out before anything changes." },
};

export function PlanRequestDrawer({
  kind: startKind,
  visit,
  upcoming,
  close,
  show,
  onSent,
  memberId,
}: {
  kind: RequestKind;
  visit?: Row | null;
  upcoming?: Row | null;
  memberId?: string;
  close: () => void;
  show: (s: string) => void;
  onSent: () => void;
}) {
  const [kind, setKind] = useState<RequestKind>(startKind),
    [step, setStep] = useState<"form" | "offer">("form"),
    [preferred, setPreferred] = useState(""),
    [months, setMonths] = useState(1),
    [reason, setReason] = useState(""),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const target = visit || upcoming || null;
  const targetText = target?.scheduled_start
    ? `${target.title} · ${when(target.scheduled_start, { weekday: "short", month: "short", day: "numeric" })}`
    : target?.title || "";

  const send = async (as: RequestKind = kind, noteText: string = note) => {
    setBusy(true);
    setError("");
    const { error: failed } = await db.rpc("care_member_plan_request", {
      p_kind: as,
      p_visit_id: as === "reschedule" || as === "skip" ? target?.id || null : null,
      p_pause_months: as === "pause" ? months : null,
      p_reason: as === "cancel" || as === "pause" || as === "skip" ? reason || null : null,
      p_note: noteText || null,
      p_preferred_dates: as === "reschedule" ? preferred || null : null,
      p_member_id: memberId || null,
    });
    setBusy(false);
    if (failed) {
      setError(
        /function|does not exist|schema cache/i.test(failed.message)
          ? "Requests aren't turned on yet. Please message your team instead."
          : failed.message || "Your request could not be sent.",
      );
      return;
    }
    show(KIND_TEXT[as].sent);
    onSent();
    close();
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (kind === "cancel" && step === "form") {
      if (!reason) return setError("Pick the main reason, so we can help.");
      setError("");
      setStep("offer");
      return;
    }
    void send();
  };

  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={close} />
      <aside className="ds-drawer mp-request" role="dialog" aria-modal="true" aria-labelledby="mp-request-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" aria-label="Close" onClick={close}>
          <DrawerBack close={close} />
        </button>
        <form className="ds-drawer-body" onSubmit={submit}>
          <div className="ds-drawer-head">
            <h2 id="mp-request-title">{step === "offer" ? "Before you go" : KIND_TEXT[kind].title}</h2>
          </div>
          {step === "offer" ? (
            <div className="mp-offer">
              <p className="ds-note">
                {reason === "Moving away"
                  ? "Sorry to see you go. If the new owners or your new home are nearby, we can move your plan instead."
                  : reason === "Too expensive right now"
                    ? "Many members pause for a few months instead of cancelling. You keep your plan and your home's visit history."
                    : reason === "Not happy with the service"
                      ? "We'd like the chance to make it right. Your team will reach out to fix what went wrong."
                      : "You don't have to cancel to take a break. Pausing keeps your plan and your visit history."}
              </p>
              <button type="button" className="mp-offer-pick is-best" disabled={busy} onClick={() => { setKind("pause"); void send("pause"); }}>
                <span className="ds-icon-tile mp-tile-ok"><Icon name="today" size={18} /></span>
                <span className="ds-item-body"><b>Pause for {months} month{months === 1 ? "" : "s"} instead</b><small>Pick up right where you left off.</small></span>
                <select aria-label="How long to pause" value={months} onClick={(e) => e.stopPropagation()} onChange={(e) => setMonths(Number(e.target.value))}>
                  {[1, 2, 3, 6].map((m) => <option key={m} value={m}>{m} mo</option>)}
                </select>
              </button>
              {upcoming && (
                <button type="button" className="mp-offer-pick" disabled={busy} onClick={() => { setKind("skip"); void send("skip"); }}>
                  <span className="ds-icon-tile"><Icon name="calendar" size={18} /></span>
                  <span className="ds-item-body"><b>Just skip the next visit</b><small>{targetText}</small></span>
                </button>
              )}
              <button type="button" className="mp-offer-pick" disabled={busy} onClick={() => { const callMe = `${note ? `${note}\n` : ""}Please call me before I cancel.`; setNote(callMe); setKind("cancel"); void send("cancel", callMe); }}>
                <span className="ds-icon-tile"><Icon name="inbox" size={18} /></span>
                <span className="ds-item-body"><b>Talk to someone first</b><small>Your team will call you. Nothing changes until you decide.</small></span>
              </button>
              {error && <p className="mp-req-error" role="alert">{error}</p>}
              <div className="ds-form-actions mp-offer-actions">
                <button type="button" className="ds-btn ds-btn-ghost" onClick={() => setStep("form")}>Back</button>
                <button type="button" className="ds-btn mp-still-cancel" disabled={busy} onClick={() => void send("cancel")}>
                  {busy ? "Sending…" : "Still cancel my plan"}
                </button>
              </div>
            </div>
          ) : (
            <>
              {(kind === "reschedule" || kind === "skip") && target && (
                <div className="mp-request-visit">
                  <span className="ds-icon-tile"><Icon name="calendar" size={18} /></span>
                  <span className="ds-item-body"><b>{target.title}</b><small>{target.scheduled_start ? when(target.scheduled_start, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Not scheduled yet"}</small></span>
                </div>
              )}
              <div className="ds-form-grid">
                {kind === "reschedule" && (
                  <label className="ds-field wide">
                    What days and times work better?
                    <input required placeholder="e.g. Any weekday morning next week" value={preferred} onChange={(e) => setPreferred(e.target.value)} />
                  </label>
                )}
                {kind === "skip" && (
                  <label className="ds-field wide">
                    Why skip? (optional)
                    <select value={reason} onChange={(e) => setReason(e.target.value)}>
                      <option value="">Choose one</option>
                      {["Traveling", "Home doesn't need it yet", "Construction or painting", "Money is tight this month", "Something else"].map((r) => <option key={r}>{r}</option>)}
                    </select>
                  </label>
                )}
                {kind === "pause" && (
                  <>
                    <label className="ds-field">
                      Pause for
                      <select value={months} onChange={(e) => setMonths(Number(e.target.value))}>
                        {[1, 2, 3, 6].map((m) => <option key={m} value={m}>{m} month{m === 1 ? "" : "s"}</option>)}
                      </select>
                    </label>
                    <label className="ds-field">
                      Reason (optional)
                      <select value={reason} onChange={(e) => setReason(e.target.value)}>
                        <option value="">Choose one</option>
                        {["Traveling", "Money is tight right now", "Selling the house", "Seasonal break", "Something else"].map((r) => <option key={r}>{r}</option>)}
                      </select>
                    </label>
                  </>
                )}
                {kind === "cancel" && (
                  <fieldset className="ds-field wide mp-reasons">
                    <legend>What&apos;s the main reason?</legend>
                    {CANCEL_REASONS.map((r) => (
                      <label key={r} className={`mp-reason ${reason === r ? "is-on" : ""}`}>
                        <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} />
                        {r}
                      </label>
                    ))}
                  </fieldset>
                )}
                <label className="ds-field wide">
                  Anything else? (optional)
                  <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
                </label>
              </div>
              <p className="ds-note mp-request-note">
                {kind === "cancel"
                  ? "Nothing changes yet. Next we'll show a couple of options, then your team confirms with you."
                  : "This goes straight to your team. They'll confirm by text or email, and nothing changes until they do."}
              </p>
              {error && <p className="mp-req-error" role="alert">{error}</p>}
              <div className="ds-form-actions">
                <button type="button" className="ds-btn ds-btn-ghost" onClick={close}>Never mind</button>
                <button className="ds-btn ds-btn-primary" disabled={busy}>
                  {busy ? "Sending…" : kind === "cancel" ? "Continue" : "Send request"}
                </button>
              </div>
            </>
          )}
        </form>
      </aside>
    </div>
  );
}

const STATUS_TEXT: Record<string, string> = { open: "Waiting on your team", done: "Done", declined: "Couldn't do this one", withdrawn: "Withdrawn" };
const KIND_LABEL: Record<string, string> = { reschedule: "Change a visit date", skip: "Skip a visit", pause: "Pause my plan", cancel: "Cancel my plan" };

export function useMyRequests(memberId: string, bump: number) {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    let live = true;
    void db
      .from("member_plan_requests")
      .select("*")
      .eq("member_id", memberId)
      .order("created_at", { ascending: false })
      .limit(10)
      .then(({ data, error }) => live && setRows(error ? null : data || []));
    return () => {
      live = false;
    };
  }, [memberId, bump]);
  return rows;
}

/** Settings > Your plan: move, skip, pause or cancel, and past requests. */
export function ManagePlan({ memberId, upcoming, open, bump }: { memberId: string; upcoming: Row | null; open: (kind: RequestKind, visit?: Row | null) => void; bump: number }) {
  const requests = useMyRequests(memberId, bump);
  const items: [RequestKind, IconName, string, string][] = [
    ["reschedule", "calendar", "Change a visit date", upcoming?.scheduled_start ? `Next: ${when(upcoming.scheduled_start, { weekday: "short", month: "short", day: "numeric" })}` : "Ask for a different day"],
    ["skip", "today", "Skip a visit", "Traveling or don't need it yet? Skip one."],
    ["pause", "heart", "Pause my plan", "Take 1 to 6 months off, then pick up where you left off"],
  ];
  return (
    <section className="ds-card mp-manage">
      <div className="ds-card-head"><h2>Your plan</h2></div>
      <div className="ds-list">
        {items.map(([kind, icon, title, sub]) => (
          <button type="button" key={kind} className="ds-route-pick" onClick={() => open(kind, kind === "pause" ? null : upcoming)}>
            <span className="ds-icon-tile"><Icon name={icon} size={18} /></span>
            <span className="ds-item-body"><b>{title}</b><small>{sub}</small></span>
            <Icon name="chevron" size={16} />
          </button>
        ))}
      </div>
      {requests && requests.length > 0 && (
        <div className="mp-manage-history">
          <p className="mp-eyebrow">Your requests</p>
          {requests.map((r) => (
            <div className="mp-manage-row" key={r.id}>
              <span className="ds-item-body">
                <b>{KIND_LABEL[r.kind] || r.kind}{r.kind === "pause" && r.pause_months ? ` · ${r.pause_months} mo` : ""}</b>
                <small>{when(r.created_at, { month: "short", day: "numeric" })}{r.preferred_dates ? ` · ${r.preferred_dates}` : ""}{r.staff_note ? ` · ${r.staff_note}` : ""}</small>
              </span>
              <span className={`ds-pill ${r.status === "done" ? "ds-pill-ok" : r.status === "open" ? "ds-pill-warn" : ""}`}>{STATUS_TEXT[r.status] || r.status}</span>
            </div>
          ))}
        </div>
      )}
      <button type="button" className="mp-cancel-link" onClick={() => open("cancel")}>Cancel my plan</button>
    </section>
  );
}

/* ---------- Quick actions (+) ---------- */

export function MemberQuickActions({
  open,
  setOpen,
  actions,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  actions: { key: string; icon: IconName; label: string; run: () => void }[];
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    document.documentElement.classList.add("rw-quick-open");
    return () => {
      window.removeEventListener("keydown", onKey);
      document.documentElement.classList.remove("rw-quick-open");
    };
  }, [open, setOpen]);
  return (
    <>
      <button
        type="button"
        className={`rw-quick-fab mp-quick-fab${open ? " is-open" : ""}`}
        aria-label={open ? "Close quick actions" : "Quick actions"}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen(!open)}
      >
        <Icon name="plus" size={26} />
      </button>
      {open && (
        <div className="rw-quick-layer">
          <button type="button" className="rw-quick-backdrop" aria-label="Close" onClick={() => setOpen(false)} />
          <div className="rw-quick-list" role="menu" aria-label="Quick actions">
            <p className="rw-quick-title">Quick actions</p>
            {actions.map((item, index) => (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                className="rw-quick-pill"
                style={{ animationDelay: `${(actions.length - 1 - index) * 22}ms` }}
                onClick={() => {
                  setOpen(false);
                  item.run();
                }}
              >
                <span className="rw-quick-icon"><Icon name={item.icon} size={20} /></span>
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
