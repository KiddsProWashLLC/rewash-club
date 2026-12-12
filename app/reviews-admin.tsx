"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows and function results are untyped across this app */
// Reviews (NiceJob style): get more Google reviews on autopilot.
//
//   Get reviews  the company's Google review link (Find my business, paste,
//                or from Google Business Profile), the "Ask for a Google
//                review" automation built from a simple form (message boxes,
//                up to 3 texts + 3 emails a few days apart, stops when they
//                tap the Google button or send private feedback), "Ask now"
//                for one customer, and the Google Business Profile connection.
//   Requests     who was asked and what they did.
//   Feedback     what customers told the company privately.
//   Reviews      Google reviews (pulled once connected; reply from here) and
//                reviews added by hand. Feature or hide for the widget.
//   Widget       the website widget code and showing reviews on estimates
//                and the quote form.
//
// The automation itself is a normal Automations row (system_key
// google_reviews); rules live in supabase/functions/_shared/reviews.mjs.
import "./campaigns.css";
import "./automations.css";
import "./reviews.css";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { callFunction } from "./payments";
import { companyTimeZone } from "./company-time.mjs";
import { Icon } from "./theme/icons";
import { Empty, PageHead, Stat, StatusPill } from "./theme/ui";
import DrawerBack from "./drawer-back";
import { fillTemplate, finalText, STOP_LABELS } from "../supabase/functions/_shared/automations.mjs";
import {
  DEFAULT_SETTINGS,
  DELAYS,
  MAX_ATTEMPTS,
  REVIEW_TRIGGERS,
  askCounts,
  cleanReviewSettings,
  describePlan,
  isGoogleLink,
  requestStatus,
  reviewAutomation,
  reviewSettingsProblem,
  reviewUrlProblem,
  shortName,
  type ReviewSettings,
} from "../supabase/functions/_shared/reviews.mjs";

type Props = {
  organizationId: string;
  portalSlug: string;
  companyName: string;
  showToast: (s: string) => void;
  navigate: (section: string) => void;
};
type Tab = "setup" | "requests" | "feedback" | "reviews" | "widget";

export const REVIEWS_SQL = "supabase/migrations/20270111100000_google_reviews.sql";
const missingSql = (msg?: string) => /review|schema cache|does not exist|stop_on_review|system_key/i.test(msg || "");
const google = <T = any,>(body: Record<string, unknown>) => callFunction<T>("google-business", body);
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");
const personOf = (r: any) => {
  const p = [r.members, r.leads].find((x) => x && !Array.isArray(x) && (x.first_name || x.last_name));
  return `${p?.first_name || ""} ${p?.last_name || ""}`.trim() || "A customer";
};
const SAMPLE_LINK = "https://app.rewashclub.com/r/Ab3dE5gH7k";
const appBase = () => (typeof window === "undefined" ? "https://app.rewashclub.com" : window.location.origin);

export function Stars({ value, size = 15 }: { value: number | null | undefined; size?: number }) {
  const n = Math.round(Number(value) || 0);
  return (
    <span className="rv-stars" aria-label={`${n} out of 5 stars`} role="img">
      {[1, 2, 3, 4, 5].map((i) => (
        <Icon key={i} name="star" size={size} className={i <= n ? "on" : ""} />
      ))}
    </span>
  );
}

export default function ReviewsAdmin({ organizationId, portalSlug, companyName, showToast, navigate }: Props) {
  const [tab, setTab] = useState<Tab>(() => {
      if (typeof window === "undefined" || !sessionStorage.getItem("rewash:reviews-tab")) return "setup";
      const t = sessionStorage.getItem("rewash:reviews-tab") as Tab;
      sessionStorage.removeItem("rewash:reviews-tab");
      return t;
    }),
    [loading, setLoading] = useState(true),
    [needsSql, setNeedsSql] = useState(false),
    [settings, setSettings] = useState<any>(null),
    [automation, setAutomation] = useState<any>(null),
    [requests, setRequests] = useState<any[]>([]),
    [feedback, setFeedback] = useState<any[]>([]),
    [reviews, setReviews] = useState<any[]>([]),
    [gbp, setGbp] = useState<any>(null),
    [loadedAt, setLoadedAt] = useState(0);

  const load = async () => {
    const [s, a, rq, fb, rv] = await Promise.all([
      db.from("organization_review_settings").select("*").eq("organization_id", organizationId).maybeSingle(),
      db.from("automations").select("*").eq("organization_id", organizationId).eq("system_key", "google_reviews").maybeSingle(),
      db
        .from("review_requests")
        .select("*,members(first_name,last_name),leads(first_name,last_name),automation_runs(status,stop_reason,next_run_at)")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .limit(300),
      db
        .from("review_feedback")
        .select("*,members(first_name,last_name,phone),leads(first_name,last_name,phone)")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .limit(200),
      db.from("reviews").select("*").eq("organization_id", organizationId).order("reviewed_at", { ascending: false }).limit(300),
    ]);
    const problem = s.error || a.error || rq.error || fb.error || rv.error;
    if (problem) {
      setNeedsSql(missingSql(problem.message));
      if (!missingSql(problem.message)) showToast(`Reviews could not be loaded: ${problem.message}`);
    } else setNeedsSql(false);
    setSettings(s.data || null);
    setAutomation(a.data || null);
    setRequests(rq.data || []);
    setFeedback(fb.data || []);
    setReviews(rv.data || []);
    setLoadedAt(Date.now());
    setLoading(false);
    const status = await google({ action: "status" });
    setGbp(status.data || { error: status.error });
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads from the database
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the company changes
  }, [organizationId]);

  const monthAgo = loadedAt - 30 * 86400000;
  const stats = useMemo(() => {
    const recent = requests.filter((r) => r.sent_count > 0 && new Date(r.created_at).getTime() > monthAgo);
    const tapped = recent.filter((r) => r.clicked_at || r.reviewed_at).length;
    return {
      asked: recent.length,
      tapped,
      rate: recent.length ? Math.round((tapped / recent.length) * 100) : 0,
      openFeedback: feedback.filter((f) => !f.resolved_at).length,
    };
  }, [requests, feedback, monthAgo]);

  if (loading)
    return (
      <section className="ds-page cm-page rv-page">
        <PageHead title="Reviews" />
        <Empty>Loading…</Empty>
      </section>
    );
  if (needsSql)
    return (
      <section className="ds-page cm-page rv-page">
        <PageHead title="Reviews" />
        <p className="ds-callout cm-warn">
          Reviews need one database update first. Run <code>{REVIEWS_SQL}</code> in the Supabase SQL editor, then reload this page.
        </p>
      </section>
    );

  const rating = settings?.google_rating;
  return (
    <section className="ds-page cm-page rv-page">
      <PageHead title="Reviews" subtitle="Get more Google reviews on autopilot, hear about problems privately, and show off your best reviews." />

      <div className="ds-stats">
        <Stat
          label="Google rating"
          value={rating ? <span className="rv-stat-rating">{Number(rating).toFixed(1)} <Icon name="star" size={18} /></span> : "—"}
          sub={settings?.google_review_count ? `${settings.google_review_count} reviews on Google` : "Add your Google listing"}
          onClick={() => setTab(rating ? "reviews" : "setup")}
        />
        <Stat label="Asked (30 days)" value={stats.asked} sub={automation?.enabled ? "Review requests are on" : "Review requests are off"} onClick={() => setTab("requests")} />
        <Stat label="Tapped Google" value={`${stats.rate}%`} sub={`${stats.tapped} of ${stats.asked} asked`} tone={stats.rate >= 25 ? "ok" : undefined} onClick={() => setTab("requests")} />
        <Stat label="Private feedback" value={stats.openFeedback} sub="Waiting for you" tone={stats.openFeedback ? "warn" : undefined} onClick={() => setTab("feedback")} />
      </div>

      <div className="ds-tabs" role="tablist" aria-label="Review sections">
        {(
          [
            ["setup", "Get reviews"],
            ["requests", "Requests"],
            ["feedback", "Feedback"],
            ["reviews", "Reviews"],
            ["widget", "Widget"],
          ] as const
        ).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
            {label}
            {key === "feedback" && stats.openFeedback > 0 && <span className="rv-tab-count">{stats.openFeedback}</span>}
          </button>
        ))}
      </div>

      {tab === "setup" && (
        <>
          <ReviewLinkCard organizationId={organizationId} companyName={companyName} settings={settings} gbp={gbp} showToast={showToast} onSaved={load} />
          <AskCard organizationId={organizationId} companyName={companyName} settings={settings} automation={automation} showToast={showToast} onSaved={load} navigate={navigate} />
          <GoogleCard gbp={gbp} showToast={showToast} onChanged={load} />
        </>
      )}
      {tab === "requests" && <RequestsList requests={requests} />}
      {tab === "feedback" && <FeedbackList rows={feedback} showToast={showToast} onChanged={load} navigate={navigate} />}
      {tab === "reviews" && <ReviewsList organizationId={organizationId} rows={reviews} gbp={gbp} showToast={showToast} onChanged={load} setTab={setTab} />}
      {tab === "widget" && <WidgetCard organizationId={organizationId} portalSlug={portalSlug} settings={settings} showToast={showToast} onSaved={load} />}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Your Google review link

function ReviewLinkCard({ organizationId, companyName, settings, gbp, showToast, onSaved }: { organizationId: string; companyName: string; settings: any; gbp: any; showToast: (s: string) => void; onSaved: () => void }) {
  const url = settings?.google_review_url || "";
  const [editing, setEditing] = useState(!url),
    [query, setQuery] = useState(companyName),
    [found, setFound] = useState<any[] | null>(null),
    [paste, setPaste] = useState(url),
    [busy, setBusy] = useState("");
  const search = async () => {
    setBusy("search");
    const { data, error } = await google<{ places: any[] }>({ action: "find_place", query });
    setBusy("");
    if (error) return showToast(error);
    setFound(data?.places || []);
  };
  const use = async (p: any) => {
    setBusy(p.place_id);
    const { error } = await google({ action: "use_place", place_id: p.place_id });
    setBusy("");
    if (error) return showToast(error);
    showToast(`Saved. Review requests will send people to ${p.name} on Google.`);
    setEditing(false);
    setFound(null);
    onSaved();
  };
  const savePaste = async () => {
    const v = paste.trim();
    const problem = reviewUrlProblem(v);
    if (!v) return showToast("Paste your review link first.");
    if (problem) return showToast(problem);
    setBusy("paste");
    const { error } = await db
      .from("organization_review_settings")
      .upsert({ organization_id: organizationId, google_review_url: v, updated_at: new Date().toISOString() }, { onConflict: "organization_id" });
    setBusy("");
    if (error) return showToast(`Not saved: ${error.message}`);
    showToast("Review link saved.");
    setEditing(false);
    onSaved();
  };
  return (
    <section className="ds-card rv-card">
      <div className="rv-card-head">
        <span className="rv-card-icon">
          <Icon name="link" size={18} />
        </span>
        <div>
          <h2>Your Google review link</h2>
          <p className="cm-fine">Where review requests send people. It opens Google’s “write a review” box for your business.</p>
        </div>
      </div>
      {url && !editing ? (
        <div className="rv-link-saved">
          <div className="rv-link-text">
            {settings?.google_place_name && <b>{settings.google_place_name}</b>}
            {settings?.google_place_address && <small>{settings.google_place_address}</small>}
            <code>{url}</code>
            {!isGoogleLink(url) && <small className="cm-warn-text">This isn’t a Google link. That’s fine if it’s where you want reviews.</small>}
          </div>
          <div className="rv-actions">
            <a className="ds-btn ds-btn-sm" href={url} target="_blank" rel="noreferrer">
              Test it
            </a>
            <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => setEditing(true)}>
              Change
            </button>
          </div>
        </div>
      ) : (
        <div className="rv-link-edit">
          {gbp?.places_configured !== false && (
            <>
              <label className="ds-field">
                <span>Find your business on Google</span>
                <div className="rv-inline">
                  <input value={query} placeholder="Business name and city" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} />
                  <button className="ds-btn ds-btn-primary" disabled={busy === "search"} onClick={search}>
                    <Icon name="search" size={16} /> {busy === "search" ? "Searching…" : "Find"}
                  </button>
                </div>
              </label>
              {found && (
                <div className="rv-found">
                  {found.length === 0 && <p className="cm-fine">Nothing found. Try your business name and city, or paste your link below.</p>}
                  {found.map((p) => (
                    <div key={p.place_id} className="rv-found-row">
                      <span>
                        <b>{p.name}</b>
                        <small>{p.address}</small>
                        {p.rating ? (
                          <small className="rv-found-rating">
                            <Stars value={p.rating} size={12} /> {Number(p.rating).toFixed(1)} · {p.review_count} reviews
                          </small>
                        ) : (
                          <small>No reviews yet</small>
                        )}
                      </span>
                      <button className="ds-btn ds-btn-sm ds-btn-primary" disabled={Boolean(busy)} onClick={() => use(p)}>
                        {busy === p.place_id ? "Saving…" : "This is me"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <p className="rv-or">or</p>
            </>
          )}
          <label className="ds-field">
            <span>Paste your review link</span>
            <div className="rv-inline">
              <input value={paste} inputMode="url" placeholder="https://g.page/r/…/review" onChange={(e) => setPaste(e.target.value)} />
              <button className="ds-btn" disabled={busy === "paste"} onClick={savePaste}>
                Save
              </button>
            </div>
            <small>In Google, open your Business Profile, tap “Ask for reviews”, and copy the link.</small>
          </label>
          {url && (
            <button className="ds-btn ds-btn-ghost ds-btn-sm rv-cancel" onClick={() => setEditing(false)}>
              Cancel
            </button>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Ask for a Google review (the ready-made automation)

function AskCard({ organizationId, companyName, settings, automation, showToast, onSaved, navigate }: { organizationId: string; companyName: string; settings: any; automation: any; showToast: (s: string) => void; onSaved: () => void; navigate: (s: string) => void }) {
  const [form, setForm] = useState<ReviewSettings>(() => cleanReviewSettings(settings?.ask && Object.keys(settings.ask).length ? settings.ask : DEFAULT_SETTINGS)),
    [busy, setBusy] = useState(false),
    [asking, setAsking] = useState(false);
  const set = (patch: Partial<ReviewSettings>) => setForm((f) => ({ ...f, ...patch }));
  const reviewUrl = settings?.google_review_url || "";
  const problem = reviewSettingsProblem(form, reviewUrl);
  const counts = askCounts(form);
  const on = Boolean(automation?.enabled);
  const sample = { first_name: "Jane", company: companyName, review_link: SAMPLE_LINK };
  const textPreview = finalText(fillTemplate(form.text_body, sample), companyName);

  const save = async (enabled: boolean) => {
    if (enabled && problem) return showToast(problem);
    setBusy(true);
    const clean = cleanReviewSettings(form);
    const { error: settingsError } = await db
      .from("organization_review_settings")
      .upsert({ organization_id: organizationId, ask: clean, updated_at: new Date().toISOString() }, { onConflict: "organization_id" });
    if (settingsError) {
      setBusy(false);
      return showToast(`Not saved: ${settingsError.message}`);
    }
    const row = { ...reviewAutomation(clean), enabled, time_zone: companyTimeZone() || "America/New_York" };
    const { error } = automation?.id
      ? await db.from("automations").update(row).eq("id", automation.id)
      : await db.from("automations").insert({ ...row, organization_id: organizationId });
    setBusy(false);
    if (error) return showToast(`Not saved: ${error.message}`);
    showToast(enabled ? "Saved. Review requests are on." : automation?.enabled ? "Review requests are off. Anyone being asked was stopped." : "Saved. Review requests are off until you turn them on.");
    onSaved();
  };

  const field = (key: "text_body" | "email_body", label: string, rows: number, max: number) => (
    <label className="ds-field">
      <span>{label}</span>
      <textarea rows={rows} maxLength={max} value={form[key]} onChange={(e) => set({ [key]: e.target.value } as any)} />
      <span className="rv-chips">
        {["{first_name}", "{company}", "{review_link}"].map((tag) => (
          <button key={tag} type="button" className="au-chip" onClick={() => set({ [key]: `${form[key].replace(/\s*$/, "")} ${tag}` } as any)}>
            + {tag}
          </button>
        ))}
        <small>{form[key].length}/{max}</small>
      </span>
    </label>
  );

  return (
    <section className="ds-card rv-card">
      <div className="rv-card-head">
        <span className="rv-card-icon">
          <Icon name="bolt" size={18} />
        </span>
        <div className="rv-grow">
          <h2>Ask for a Google review automatically</h2>
          <p className="cm-fine">{describePlan(form)}</p>
        </div>
        <label className="au-switch" title={on ? "On" : "Off"}>
          <input type="checkbox" checked={on} disabled={busy} onChange={() => save(!on)} />
          <span aria-hidden="true" />
          <em>{on ? "On" : "Off"}</em>
        </label>
      </div>

      <div className="rv-grid">
        <label className="ds-field">
          <span>Start when</span>
          <select value={form.trigger} onChange={(e) => set({ trigger: e.target.value })}>
            {REVIEW_TRIGGERS.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="ds-field">
          <span>First ask</span>
          <select value={form.delay_hours} onChange={(e) => set({ delay_hours: Number(e.target.value) })}>
            {DELAYS.map((d) => (
              <option key={d.hours} value={d.hours}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label className="ds-field">
          <span>Ask up to</span>
          <select value={form.attempts} onChange={(e) => set({ attempts: Number(e.target.value) })}>
            {Array.from({ length: MAX_ATTEMPTS }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n} time{n === 1 ? "" : "s"}
              </option>
            ))}
          </select>
        </label>
        <label className="ds-field">
          <span>Days between asks</span>
          <select value={form.gap_days} disabled={form.attempts === 1} onChange={(e) => set({ gap_days: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5, 7, 10, 14].map((n) => (
              <option key={n} value={n}>
                {n} day{n === 1 ? "" : "s"}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="rv-channel">
        <label className="ds-check">
          <input type="checkbox" checked={form.send_texts} onChange={(e) => set({ send_texts: e.target.checked })} />
          <b>Text</b>
          <small className="cm-fine">{counts.texts ? `up to ${counts.texts}` : "off"}</small>
        </label>
        {form.send_texts && (
          <>
            {field("text_body", "What the text says", 4, 600)}
            <div className="rv-preview">
              <small>What Jane gets</small>
              <p className="rv-bubble">{textPreview}</p>
            </div>
          </>
        )}
      </div>

      <div className="rv-channel">
        <label className="ds-check">
          <input type="checkbox" checked={form.send_emails} onChange={(e) => set({ send_emails: e.target.checked })} />
          <b>Email</b>
          <small className="cm-fine">{counts.emails ? `up to ${counts.emails}` : "off"}</small>
        </label>
        {form.send_emails && (
          <>
            <label className="ds-field">
              <span>Subject</span>
              <input value={form.email_subject} maxLength={160} onChange={(e) => set({ email_subject: e.target.value })} />
            </label>
            {field("email_body", "What the email says", 9, 5000)}
          </>
        )}
      </div>

      <div className="rv-options">
        <label className="ds-check">
          <input type="checkbox" checked={form.remind_wording} onChange={(e) => set({ remind_wording: e.target.checked })} />
          Word the 2nd and 3rd asks as a friendly reminder
        </label>
        <label className="ds-check">
          <input type="checkbox" checked={form.ask_again} onChange={(e) => set({ ask_again: e.target.checked })} />
          Ask the same customer again after later visits (if they never tapped the link)
        </label>
      </div>

      <p className="cm-fine rv-stop-note">
        <Icon name="stop" size={14} /> Stops on its own as soon as they tap your Google review button, send you private feedback, or text you back. Once Google Business Profile is connected, it also stops when their review shows up on Google. Texts only go to customers who agreed to texts, 8 AM to 8 PM.
      </p>

      {problem && <p className="cm-bad">{problem}</p>}
      <div className="ds-form-actions rv-save">
        {automation?.id && (
          <button className="ds-btn ds-btn-ghost" disabled={!on} title={on ? "" : "Turn review requests on first"} onClick={() => setAsking(true)}>
            <Icon name="user" size={16} /> Ask a customer now
          </button>
        )}
        {automation?.id && (
          <button className="ds-btn ds-btn-ghost" onClick={() => navigate("Automations")}>
            See it in Automations
          </button>
        )}
        <span className="au-spacer" />
        <button className="ds-btn" disabled={busy} onClick={() => save(on)}>
          Save
        </button>
        {!on && (
          <button className="ds-btn ds-btn-primary" disabled={busy || Boolean(problem)} onClick={() => save(true)}>
            Save and turn on
          </button>
        )}
      </div>
      {asking && automation?.id && <AskNow organizationId={organizationId} automationId={automation.id} showToast={showToast} onClose={() => setAsking(false)} onDone={onSaved} />}
    </section>
  );
}

function AskNow({ organizationId, automationId, showToast, onClose, onDone }: { organizationId: string; automationId: string; showToast: (s: string) => void; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState(""),
    [rows, setRows] = useState<any[]>([]),
    [busy, setBusy] = useState("");
  useEffect(() => {
    const t = window.setTimeout(async () => {
      let query = db.from("members").select("id,first_name,last_name,phone,email").eq("organization_id", organizationId).order("first_name").limit(30);
      const term = q.trim().replace(/[%,()]/g, " ");
      if (term) query = query.or(`first_name.ilike.%${term}%,last_name.ilike.%${term}%,email.ilike.%${term}%,phone.ilike.%${term}%`);
      const { data } = await query;
      setRows(data || []);
    }, 200);
    return () => window.clearTimeout(t);
  }, [q, organizationId]);
  const ask = async (m: any) => {
    setBusy(m.id);
    const { data, error } = await db.rpc("care_admin_start_automation", { p_automation_id: automationId, p_lead_id: null, p_member_id: m.id });
    setBusy("");
    if (error) return showToast(error.message);
    if (!data) return showToast(`${m.first_name || "They"} already got this review request (or already answered it).`);
    showToast(`Asking ${m.first_name || "them"} for a review now.`);
    onDone();
    onClose();
  };
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={onClose} />
      <section className="ds-modal cm-sheet rv-ask" role="dialog" aria-modal="true" aria-labelledby="rv-ask-title">
        <div className="ds-modal-head">
          <h2 id="rv-ask-title">Ask a customer now</h2>
          <button className="ds-btn ds-btn-ghost ds-btn-sm cm-sheet-close" onClick={onClose} aria-label="Close">
            <DrawerBack close={onClose} />
          </button>
        </div>
        <p className="cm-fine">They get the same review request and reminders as everyone else, starting after your first-ask wait. Texts only go 8 AM to 8 PM, and only if they agreed to texts.</p>
        <input className="rv-search" value={q} placeholder="Search customers" onChange={(e) => setQ(e.target.value)} />
        <div className="rv-pick">
          {rows.length === 0 && <Empty>No customers found.</Empty>}
          {rows.map((m) => (
            <button key={m.id} className="ds-item cm-row" disabled={Boolean(busy)} onClick={() => ask(m)}>
              <span className="ds-item-body">
                <b>{`${m.first_name || ""} ${m.last_name || ""}`.trim() || "No name"}</b>
                <small>{[m.phone, m.email].filter(Boolean).join(" · ") || "No phone or email"}</small>
              </span>
              <span className="ds-btn ds-btn-sm">{busy === m.id ? "Asking…" : "Ask"}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Google Business Profile

function GoogleCard({ gbp, showToast, onChanged }: { gbp: any; showToast: (s: string) => void; onChanged: () => void }) {
  const [busy, setBusy] = useState("");
  const c = gbp?.connection;
  const run = async (action: string, extra: Record<string, unknown> = {}, ok = "") => {
    setBusy(action);
    const { data, error } = await google({ action, ...extra });
    setBusy("");
    if (error) return showToast(error);
    if (action === "connect_start" && data?.url) {
      window.location.assign(data.url);
      return;
    }
    if (ok) showToast(action === "sync" && data ? `Synced. ${data.new} new review${data.new === 1 ? "" : "s"}.` : ok);
    onChanged();
  };
  return (
    <section className="ds-card rv-card">
      <div className="rv-card-head">
        <span className="rv-card-icon rv-google">G</span>
        <div className="rv-grow">
          <h2>Google Business Profile</h2>
          <p className="cm-fine">Connect it to see every Google review here, get an alert for each new one, reply from the app, and stop asking people as soon as their review shows up.</p>
        </div>
        {c?.status === "active" && <StatusPill label="Connected" tone="ok" />}
        {c?.status === "error" && <StatusPill label="Needs attention" tone="bad" />}
      </div>
      {!gbp ? (
        <p className="cm-fine">Checking…</p>
      ) : c?.status === "choose_location" ? (
        <div className="rv-found">
          <p className="cm-fine">Which location should we pull reviews from?</p>
          {(c.locations || []).map((l: any) => (
            <div key={l.location} className="rv-found-row">
              <span>
                <b>{l.title}</b>
                <small>{l.address}</small>
              </span>
              <button className="ds-btn ds-btn-sm ds-btn-primary" disabled={Boolean(busy)} onClick={() => run("choose_location", { location: l.location }, `Connected ${l.title}.`)}>
                Use this
              </button>
            </div>
          ))}
        </div>
      ) : c ? (
        <div className="rv-link-saved">
          <div className="rv-link-text">
            <b>{c.location_title || "Your location"}</b>
            {c.location_address && <small>{c.location_address}</small>}
            <small>{c.last_sync_at ? `Last checked ${new Date(c.last_sync_at).toLocaleString()}` : "Not synced yet"}</small>
            {c.last_error && <small className="cm-warn-text">{c.last_error}</small>}
          </div>
          <div className="rv-actions">
            {c.status === "error" ? (
              <button className="ds-btn ds-btn-sm ds-btn-primary" disabled={Boolean(busy)} onClick={() => run("connect_start")}>
                Reconnect Google
              </button>
            ) : (
              <button className="ds-btn ds-btn-sm" disabled={Boolean(busy)} onClick={() => run("sync", {}, "Synced.")}>
                {busy === "sync" ? "Checking…" : "Check now"}
              </button>
            )}
            <button className="ds-btn ds-btn-ghost ds-btn-sm" disabled={Boolean(busy)} onClick={() => run("disconnect", {}, "Google Business Profile disconnected.")}>
              Disconnect
            </button>
          </div>
        </div>
      ) : gbp.oauth_configured ? (
        <button className="ds-btn ds-btn-primary rv-connect" disabled={Boolean(busy)} onClick={() => run("connect_start")}>
          {busy ? "Opening Google…" : "Connect Google Business Profile"}
        </button>
      ) : (
        <p className="ds-callout rv-wait">
          <b>Coming soon.</b> ReWash Club is waiting on Google to approve Business Profile access. Until then, your review link, automatic requests, private feedback and the widget all work. We’ll turn this on as soon as Google says yes.
        </p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Requests, feedback, reviews

function RequestsList({ requests }: { requests: any[] }) {
  const sent = requests.filter((r) => r.sent_count > 0 || r.clicked_at || r.feedback_at);
  if (!sent.length)
    return (
      <section className="ds-card">
        <Empty>Nobody has been asked yet. Turn on review requests under Get reviews and they start after your next finished visit or job.</Empty>
      </section>
    );
  return (
    <section className="ds-card ds-card-flush">
      {sent.map((r) => {
        const st = requestStatus(r);
        const run = Array.isArray(r.automation_runs) ? r.automation_runs[0] : r.automation_runs;
        const live = run && (run.status === "waiting" || run.status === "running");
        return (
          <div key={r.id} className="ds-item cm-row rv-request">
            <span className="ds-item-body">
              <b>
                {personOf(r)} <StatusPill label={st.label} tone={st.tone as any} />
              </b>
              <small>
                Asked {r.sent_count} time{r.sent_count === 1 ? "" : "s"}
                {r.last_sent_at ? ` · last ${day(r.last_sent_at)}` : ""}
                {live ? (run.next_run_at ? ` · next ask ${day(run.next_run_at)}` : " · in progress") : run?.stop_reason && st.key === "sent" ? ` · ${STOP_LABELS[run.stop_reason] || "done"}` : ""}
              </small>
            </span>
          </div>
        );
      })}
    </section>
  );
}

function FeedbackList({ rows, showToast, onChanged, navigate }: { rows: any[]; showToast: (s: string) => void; onChanged: () => void; navigate: (s: string) => void }) {
  if (!rows.length)
    return (
      <section className="ds-card">
        <Empty>No private feedback yet. When a customer uses “Tell us privately” on their review link, it shows up here and you get an alert.</Empty>
      </section>
    );
  const toggle = async (f: any) => {
    const { error } = await db.from("review_feedback").update({ resolved_at: f.resolved_at ? null : new Date().toISOString() }).eq("id", f.id);
    if (error) return showToast(error.message);
    onChanged();
  };
  return (
    <section className="ds-card ds-card-flush">
      {rows.map((f) => {
        const p = f.members || f.leads;
        return (
          <div key={f.id} className={`rv-feedback${f.resolved_at ? " done" : ""}`}>
            <div className="rv-feedback-head">
              <b>{personOf(f)}</b>
              {f.rating && <Stars value={f.rating} size={13} />}
              <small>{day(f.created_at)}</small>
            </div>
            <p>{f.message}</p>
            <div className="rv-actions">
              {p?.phone && (
                <a className="ds-btn ds-btn-sm" href={`tel:${p.phone}`}>
                  <Icon name="phone" size={14} /> Call
                </a>
              )}
              {p?.phone && (
                <button className="ds-btn ds-btn-sm" onClick={() => navigate("Inbox")}>
                  <Icon name="chat" size={14} /> Text
                </button>
              )}
              <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => toggle(f)}>
                <Icon name="check" size={14} /> {f.resolved_at ? "Mark not handled" : "Mark handled"}
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}

function ReviewsList({ organizationId, rows, gbp, showToast, onChanged, setTab }: { organizationId: string; rows: any[]; gbp: any; showToast: (s: string) => void; onChanged: () => void; setTab: (t: Tab) => void }) {
  const [adding, setAdding] = useState(false),
    [replying, setReplying] = useState<string | null>(null),
    [reply, setReply] = useState(""),
    [busy, setBusy] = useState("");
  const connected = gbp?.connection?.status === "active";
  const flag = async (r: any, patch: Record<string, boolean>) => {
    const { error } = await db.from("reviews").update(patch).eq("id", r.id);
    if (error) return showToast(error.message);
    onChanged();
  };
  const sendReply = async (r: any, remove = false) => {
    setBusy(r.id);
    const { error } = await google(remove ? { action: "delete_reply", review_id: r.id } : { action: "reply", review_id: r.id, text: reply });
    setBusy("");
    if (error) return showToast(error);
    showToast(remove ? "Reply removed from Google." : "Reply posted on Google.");
    setReplying(null);
    setReply("");
    onChanged();
  };
  const remove = async (r: any) => {
    const { error } = await db.from("reviews").delete().eq("id", r.id);
    if (error) return showToast(error.message);
    onChanged();
  };
  return (
    <>
      <div className="rv-list-head">
        <p className="cm-fine">
          {connected ? "Google reviews come in on their own every couple of hours." : "Connect Google Business Profile (Get reviews) to pull in your Google reviews."} Add reviews from Facebook, Nextdoor or anywhere else by hand. ★ Feature the best ones for your widget.
        </p>
        <button className="ds-btn ds-btn-primary" onClick={() => setAdding(true)}>
          <Icon name="plus" size={16} /> Add a review
        </button>
      </div>
      {rows.length === 0 ? (
        <section className="ds-card">
          <Empty>No reviews here yet.</Empty>
          {!connected && (
            <button className="ds-btn ds-btn-sm" onClick={() => setTab("setup")}>
              Set up Google
            </button>
          )}
        </section>
      ) : (
        <section className="ds-card ds-card-flush">
          {rows.map((r) => (
            <article key={r.id} className={`rv-review${r.hidden ? " hidden" : ""}`}>
              <div className="rv-review-head">
                {/* eslint-disable-next-line @next/next/no-img-element -- Google profile photos */}
                {r.author_photo_url ? <img src={r.author_photo_url} alt="" className="rv-avatar" referrerPolicy="no-referrer" /> : <span className="rv-avatar">{(r.author_name || "?").charAt(0)}</span>}
                <span className="rv-review-who">
                  <b>{r.author_name || "A customer"}</b>
                  <small>
                    <Stars value={r.rating} size={12} /> {day(r.reviewed_at)} · {r.source === "google" ? "Google" : r.source_label || "Added by you"}
                  </small>
                </span>
                {r.featured && <StatusPill label="Featured" tone="ok" />}
                {r.hidden && <StatusPill label="Hidden" tone="idle" />}
              </div>
              {r.comment ? <p className="rv-review-text">{r.comment}</p> : <p className="cm-fine">Stars only, no comment.</p>}
              {r.reply_text && (
                <div className="rv-reply">
                  <small>Your reply</small>
                  <p>{r.reply_text}</p>
                </div>
              )}
              {replying === r.id && (
                <div className="rv-reply-box">
                  <textarea rows={3} maxLength={4000} value={reply} placeholder={`Thanks so much, ${shortName(r.author_name).split(" ")[0]}!`} onChange={(e) => setReply(e.target.value)} />
                  <div className="rv-actions">
                    <button className="ds-btn ds-btn-sm ds-btn-primary" disabled={busy === r.id} onClick={() => sendReply(r)}>
                      {busy === r.id ? "Posting…" : "Post reply on Google"}
                    </button>
                    <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => setReplying(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              <div className="rv-actions">
                {r.source === "google" && connected && replying !== r.id && (
                  <button
                    className="ds-btn ds-btn-sm"
                    onClick={() => {
                      setReplying(r.id);
                      setReply(r.reply_text || "");
                    }}
                  >
                    <Icon name="chat" size={14} /> {r.reply_text ? "Edit reply" : "Reply"}
                  </button>
                )}
                {r.source === "google" && connected && r.reply_text && (
                  <button className="ds-btn ds-btn-ghost ds-btn-sm" disabled={busy === r.id} onClick={() => sendReply(r, true)}>
                    Remove reply
                  </button>
                )}
                <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => flag(r, { featured: !r.featured, hidden: false })}>
                  <Icon name="star" size={14} /> {r.featured ? "Unfeature" : "Feature"}
                </button>
                <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => flag(r, { hidden: !r.hidden, featured: false })}>
                  {r.hidden ? "Show on widget" : "Hide from widget"}
                </button>
                {r.source !== "google" && (
                  <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => remove(r)}>
                    Delete
                  </button>
                )}
              </div>
            </article>
          ))}
        </section>
      )}
      {adding && <AddReview organizationId={organizationId} showToast={showToast} onClose={() => setAdding(false)} onSaved={onChanged} />}
    </>
  );
}

function AddReview({ organizationId, showToast, onClose, onSaved }: { organizationId: string; showToast: (s: string) => void; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ author_name: "", rating: 5, comment: "", source_label: "Facebook", reviewed_at: new Date().toISOString().slice(0, 10) }),
    [busy, setBusy] = useState(false);
  const save = async () => {
    if (!form.author_name.trim() || !form.comment.trim()) return showToast("Add the reviewer's name and what they said.");
    setBusy(true);
    const { error } = await db.from("reviews").insert({
      organization_id: organizationId,
      author_name: form.author_name.trim().slice(0, 120),
      rating: form.rating,
      comment: form.comment.trim().slice(0, 5000),
      source_label: form.source_label.trim().slice(0, 40) || null,
      reviewed_at: new Date(`${form.reviewed_at}T12:00:00`).toISOString(),
    });
    setBusy(false);
    if (error) return showToast(`Not saved: ${error.message}`);
    showToast("Review added.");
    onSaved();
    onClose();
  };
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={onClose} />
      <section className="ds-modal cm-sheet" role="dialog" aria-modal="true" aria-labelledby="rv-add-title">
        <div className="ds-modal-head">
          <h2 id="rv-add-title">Add a review</h2>
          <button className="ds-btn ds-btn-ghost ds-btn-sm cm-sheet-close" onClick={onClose} aria-label="Close">
            <DrawerBack close={onClose} />
          </button>
        </div>
        <p className="cm-fine">Copy in a real review a customer left you somewhere else. It shows with where it came from.</p>
        <label className="ds-field">
          <span>Their name</span>
          <input value={form.author_name} maxLength={120} placeholder="Jane Doe" onChange={(e) => setForm({ ...form, author_name: e.target.value })} />
        </label>
        <div className="rv-grid">
          <label className="ds-field">
            <span>Stars</span>
            <select value={form.rating} onChange={(e) => setForm({ ...form, rating: Number(e.target.value) })}>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n} star{n === 1 ? "" : "s"}
                </option>
              ))}
            </select>
          </label>
          <label className="ds-field">
            <span>Where it’s from</span>
            <input value={form.source_label} maxLength={40} placeholder="Facebook" onChange={(e) => setForm({ ...form, source_label: e.target.value })} />
          </label>
          <label className="ds-field">
            <span>Date</span>
            <input type="date" value={form.reviewed_at} onChange={(e) => setForm({ ...form, reviewed_at: e.target.value })} />
          </label>
        </div>
        <label className="ds-field">
          <span>What they said</span>
          <textarea rows={5} maxLength={5000} value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} />
        </label>
        <div className="ds-form-actions">
          <button className="ds-btn ds-btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="ds-btn ds-btn-primary" disabled={busy} onClick={save}>
            Add review
          </button>
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Widget and where reviews show

function WidgetCard({ organizationId, portalSlug, settings, showToast, onSaved }: { organizationId: string; portalSlug: string; settings: any; showToast: (s: string) => void; onSaved: () => void }) {
  const s = {
    widget_enabled: settings?.widget_enabled ?? true,
    show_on_estimates: settings?.show_on_estimates ?? true,
    show_on_quote_form: settings?.show_on_quote_form ?? true,
    widget_min_rating: settings?.widget_min_rating ?? 4,
  };
  const save = async (patch: Record<string, unknown>) => {
    const { error } = await db
      .from("organization_review_settings")
      .upsert({ organization_id: organizationId, ...s, ...patch, updated_at: new Date().toISOString() }, { onConflict: "organization_id" });
    if (error) return showToast(`Not saved: ${error.message}`);
    showToast("Saved.");
    onSaved();
  };
  const pageUrl = `${appBase()}/reviews/${portalSlug}`;
  const code = `<div data-rewash-reviews="${portalSlug}"></div>\n<script src="${appBase()}/reviews-widget.js" async></script>`;
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast("Copied.");
    } catch {
      showToast("Copy didn't work. Select the text and copy it.");
    }
  };
  return (
    <>
      <section className="ds-card rv-card">
        <div className="rv-card-head">
          <span className="rv-card-icon">
            <Icon name="star" size={18} />
          </span>
          <div className="rv-grow">
            <h2>Reviews widget for your website</h2>
            <p className="cm-fine">Shows your Google rating and your best reviews. Paste this code where you want it on your website (Wix, Squarespace, WordPress: use an “Embed code” or “Custom HTML” block).</p>
          </div>
          <label className="au-switch">
            <input type="checkbox" checked={s.widget_enabled} onChange={(e) => save({ widget_enabled: e.target.checked })} />
            <span aria-hidden="true" />
            <em>{s.widget_enabled ? "On" : "Off"}</em>
          </label>
        </div>
        <pre className="rv-code">{code}</pre>
        <div className="rv-actions">
          <button className="ds-btn ds-btn-sm ds-btn-primary" onClick={() => copy(code)}>
            Copy code
          </button>
          <button className="ds-btn ds-btn-sm" onClick={() => copy(pageUrl)}>
            <Icon name="link" size={14} /> Copy reviews page link
          </button>
          <a className="ds-btn ds-btn-ghost ds-btn-sm" href={pageUrl} target="_blank" rel="noreferrer">
            Preview
          </a>
        </div>
        <label className="ds-field rv-min">
          <span>Show reviews with at least</span>
          <select value={s.widget_min_rating} onChange={(e) => save({ widget_min_rating: Number(e.target.value) })}>
            {[5, 4, 3, 1].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? "Any stars" : `${n} stars`}
              </option>
            ))}
          </select>
          <small>Featured reviews always show. Hide any review from the Reviews tab.</small>
        </label>
      </section>
      <section className="ds-card rv-card">
        <h2>Show reviews to people deciding</h2>
        <label className="ds-check">
          <input type="checkbox" checked={s.show_on_estimates} onChange={(e) => save({ show_on_estimates: e.target.checked })} />
          On estimates your customers open
        </label>
        <label className="ds-check">
          <input type="checkbox" checked={s.show_on_quote_form} onChange={(e) => save({ show_on_quote_form: e.target.checked })} />
          On your online quote request form
        </label>
        <p className="cm-fine">They see your Google rating and a few of your best reviews. Nothing shows until you have a rating or reviews.</p>
      </section>
    </>
  );
}
