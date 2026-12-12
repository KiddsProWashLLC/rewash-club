"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows and function results are untyped across this app */
// Automations: Go High Level style "when this happens, do these steps".
// A trigger (new lead from Facebook or the website, lead stage, tag, estimate
// sent/approved/declined, job finished, invoice paid, or by hand) starts a run
// for that person; the steps send texts and emails, wait, branch on If/else,
// tag, move the lead's stage and alert the team. Runs stop when the person
// replies or books (per automation). The database starts runs and the
// automations edge function walks them; step rules live in
// supabase/functions/_shared/automations.mjs.
//
// Lead sources tab: connect a Facebook Page (Lead Ads leads arrive directly,
// no Zapier), the company's quote form link, and a private lead link for a
// website or any other app (lead-intake edge function).
import "./campaigns.css";
import "./automations.css";
import { Fragment, useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { callFunction } from "./payments";
import { Icon } from "./theme/icons";
import { Empty, PageHead, Stat, StatusPill } from "./theme/ui";
import DrawerBack from "./drawer-back";
import { quoteFormUrl } from "./leads-admin";
import {
  CONDITIONS,
  LEAD_SOURCES,
  MERGE_FIELDS,
  STAGES,
  STEP_TYPES,
  STOP_LABELS,
  TRIGGERS,
  automationProblem,
  cleanSteps,
  cleanTrigger,
  countSteps,
  describeStep,
  describeTrigger,
  fillTemplate,
  finalText,
  newStepId,
  templates,
  type Path,
  type Step,
} from "../supabase/functions/_shared/automations.mjs";

type Props = {
  organizationId: string;
  portalSlug: string;
  companyName: string;
  showToast: (s: string) => void;
  navigate: (section: string) => void;
};

export const AUTOMATIONS_SQL = "supabase/migrations/20270110100000_automations.sql";
const missingSql = (msg?: string) => /automation|schema cache|does not exist|organization_facebook_pages|lead_webhooks/i.test(msg || "");
const intake = <T = any,>(body: Record<string, unknown>) => callFunction<T>("lead-intake", body);
const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
const personOf = (r: any) => {
  const p = [r.members, r.leads].find((x) => x && !Array.isArray(x) && (x.first_name || x.last_name));
  return `${p?.first_name || ""} ${p?.last_name || ""}`.trim() || "Someone";
};
const ZONES = [
  ["America/New_York", "Eastern"],
  ["America/Chicago", "Central"],
  ["America/Denver", "Mountain"],
  ["America/Phoenix", "Arizona"],
  ["America/Los_Angeles", "Pacific"],
  ["America/Anchorage", "Alaska"],
  ["Pacific/Honolulu", "Hawaii"],
] as const;
const STEP_ICON: Record<string, string> = Object.fromEntries(STEP_TYPES.map((t) => [t.key, t.icon]));
const SAMPLE = { first_name: "Jane", last_name: "Doe", services: ["House wash"], phone: "(555) 123-4567", email: "jane@example.com", source: "Facebook", address: "12 Oak St" };

// ---------------------------------------------------------------------------
// Step tree helpers (a list is named by the path of its parent "if" + branch).

type ListPath = (number | "yes" | "no")[];
function getList(steps: Step[], listPath: ListPath): Step[] {
  if (!listPath.length) return steps;
  const branch = listPath[listPath.length - 1] as "yes" | "no";
  const parent = getStep(steps, listPath.slice(0, -1));
  return (parent?.[branch] as Step[]) || [];
}
function getStep(steps: Step[], path: Path): Step | null {
  const list = getList(steps, path.slice(0, -1));
  return list[path[path.length - 1] as number] || null;
}
function setList(steps: Step[], listPath: ListPath, next: Step[]): Step[] {
  if (!listPath.length) return next;
  const branch = listPath[listPath.length - 1] as "yes" | "no";
  const parentPath = listPath.slice(0, -1);
  const parent = getStep(steps, parentPath)!;
  return setStep(steps, parentPath, { ...parent, [branch]: next });
}
function setStep(steps: Step[], path: Path, step: Step | null): Step[] {
  const listPath = path.slice(0, -1);
  const index = path[path.length - 1] as number;
  const list = [...getList(steps, listPath)];
  if (step) list[index] = step;
  else list.splice(index, 1);
  return setList(steps, listPath, list);
}
function blankStep(type: string): Step {
  const id = newStepId();
  switch (type) {
    case "send_text":
      return { id, type: "send_text", body: "Hi {first_name}, " };
    case "send_email":
      return { id, type: "send_email", subject: "", body: "Hi {first_name},\n\n\n\nThanks,\n{company}" };
    case "wait":
      return { id, type: "wait", amount: 1, unit: "days" };
    case "wait_reply":
      return { id, type: "wait_reply", amount: 1, unit: "days" };
    case "if":
      return { id, type: "if", condition: "replied", yes: [], no: [] };
    case "add_tag":
    case "remove_tag":
      return { id, type: type as Step["type"], tag: "" };
    case "move_stage":
      return { id, type: "move_stage", stage: "contacted" };
    case "notify_team":
      return { id, type: "notify_team", body: "" };
    default:
      return { id, type: "stop" };
  }
}

// ---------------------------------------------------------------------------

export default function AutomationsAdmin({ organizationId, portalSlug, companyName, showToast, navigate }: Props) {
  const [tab, setTab] = useState<"automations" | "activity" | "sources">(() => {
      // Facebook sends people back here after Connect Facebook.
      if (typeof window === "undefined" || sessionStorage.getItem("rewash:automations-tab") !== "sources") return "automations";
      sessionStorage.removeItem("rewash:automations-tab");
      return "sources";
    }),
    [loadedAt, setLoadedAt] = useState(0),
    [rows, setRows] = useState<any[]>([]),
    [runs, setRuns] = useState<any[]>([]),
    [loading, setLoading] = useState(true),
    [needsSql, setNeedsSql] = useState(false),
    [editing, setEditing] = useState<any>(null),
    [picking, setPicking] = useState(false),
    [openRun, setOpenRun] = useState<any>(null),
    [busy, setBusy] = useState("");

  const load = async () => {
    const [{ data, error }, { data: runRows, error: runError }] = await Promise.all([
      db.from("automations").select("*").eq("organization_id", organizationId).order("created_at", { ascending: true }),
      db
        .from("automation_runs")
        .select("*,leads(first_name,last_name,phone),members(first_name,last_name,phone)")
        .eq("organization_id", organizationId)
        .order("started_at", { ascending: false })
        .limit(300),
    ]);
    const problem = error || runError;
    if (problem) {
      setNeedsSql(missingSql(problem.message));
      if (!missingSql(problem.message)) showToast(`Automations could not be loaded: ${problem.message}`);
    } else setNeedsSql(false);
    setRows(data || []);
    setRuns(runRows || []);
    setLoadedAt(Date.now());
    setLoading(false);
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads from the database
    load();
    const t = window.setInterval(load, 30000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the company changes
  }, [organizationId]);

  const activeBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of runs) if (r.status === "waiting" || r.status === "running") m.set(r.automation_id, (m.get(r.automation_id) || 0) + 1);
    return m;
  }, [runs]);
  const weekAgo = loadedAt - 7 * 86400000;
  const stats = {
    on: rows.filter((r) => r.enabled).length,
    active: runs.filter((r) => r.status === "waiting" || r.status === "running").length,
    started: runs.filter((r) => new Date(r.started_at).getTime() > weekAgo).length,
    replied: runs.filter((r) => r.stop_reason === "replied" && new Date(r.finished_at || r.started_at).getTime() > weekAgo).length,
  };

  const toggle = async (a: any) => {
    if (!a.enabled) {
      const problem = automationProblem(a);
      if (problem) {
        showToast(problem);
        setEditing(a);
        return;
      }
    }
    setBusy(a.id);
    const { error } = await db.from("automations").update({ enabled: !a.enabled }).eq("id", a.id);
    setBusy("");
    if (error) return showToast(`Not saved: ${error.message}`);
    showToast(a.enabled ? `"${a.name}" is off. Anyone in it was stopped.` : `"${a.name}" is on.`);
    load();
  };

  if (loading)
    return (
      <section className="ds-page cm-page au-page">
        <PageHead title="Automations" />
        <Empty>Loading…</Empty>
      </section>
    );
  if (needsSql)
    return (
      <section className="ds-page cm-page au-page">
        <PageHead title="Automations" />
        <p className="ds-callout cm-warn">
          Automations need one database update first. Run <code>{AUTOMATIONS_SQL}</code> in the Supabase SQL editor, then reload this page.
        </p>
      </section>
    );

  return (
    <section className="ds-page cm-page au-page">
      <PageHead
        title="Automations"
        subtitle="Texts, emails and follow-ups that run on their own when a lead comes in or a job changes."
        actions={
          <button className="ds-btn ds-btn-primary" onClick={() => setPicking(true)}>
            <Icon name="plus" size={16} /> New automation
          </button>
        }
      />

      <div className="ds-stats">
        <Stat label="Automations on" value={stats.on} sub={`${rows.length} in all`} onClick={() => setTab("automations")} />
        <Stat label="People in them now" value={stats.active} sub="Waiting for their next step" onClick={() => setTab("activity")} />
        <Stat label="Started this week" value={stats.started} sub="New leads and customers" onClick={() => setTab("activity")} />
        <Stat label="Replied this week" value={stats.replied} sub="Answered a text, automation stopped" onClick={() => setTab("activity")} />
      </div>

      <div className="ds-tabs" role="tablist" aria-label="Automation sections">
        {(
          [
            ["automations", "Automations"],
            ["activity", "Activity"],
            ["sources", "Lead sources"],
          ] as const
        ).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "automations" &&
        (rows.length === 0 ? (
          <section className="ds-card cm-intro au-intro">
            <div className="cm-intro-icon">
              <Icon name="bolt" size={28} />
            </div>
            <h2>Put your follow-up on autopilot</h2>
            <p>Pick what starts it and what happens next. For example: a Facebook lead comes in, you get an alert, they get a text within a minute, and if they don’t answer they get another text tomorrow and an email after that. It stops on its own when they reply or book.</p>
            <div className="au-template-grid">
              {templates(companyName).map((t) => (
                <button key={t.key} className="au-template" onClick={() => setEditing({ ...t, enabled: false, time_zone: "America/New_York" })}>
                  <b>{t.name}</b>
                  <span>{t.description}</span>
                </button>
              ))}
            </div>
            <button className="ds-btn" onClick={() => setTab("sources")}>
              <Icon name="facebook" size={16} /> Connect Facebook lead forms
            </button>
          </section>
        ) : (
          <section className="ds-card ds-card-flush">
            {rows.map((a) => (
              <div key={a.id} className="au-row">
                <button className="au-row-main" onClick={() => (a.system_key === "google_reviews" ? navigate("Reviews") : setEditing(a))}>
                  <span className="au-row-icon">
                    <Icon name="bolt" size={18} />
                  </span>
                  <span className="ds-item-body">
                    <b>{a.name}</b>
                    <small>
                      {describeTrigger(a.trigger_type, a.trigger_config)} · {a.system_key === "google_reviews" ? "set up in Reviews" : `${countSteps(a.steps)} step${countSteps(a.steps) === 1 ? "" : "s"}`}
                      {activeBy.get(a.id) ? ` · ${activeBy.get(a.id)} in it now` : ""}
                    </small>
                  </span>
                </button>
                <label className="au-switch" title={a.enabled ? "On" : "Off"}>
                  <input type="checkbox" checked={Boolean(a.enabled)} disabled={busy === a.id} onChange={() => toggle(a)} />
                  <span aria-hidden="true" />
                  <em>{a.enabled ? "On" : "Off"}</em>
                </label>
              </div>
            ))}
          </section>
        ))}

      {tab === "activity" && (
        <section className="ds-card ds-card-flush">
          {runs.length === 0 ? (
            <Empty>Nobody has gone through an automation yet. When a trigger happens, people show up here with the step they’re on.</Empty>
          ) : (
            runs.map((r) => {
              const a = rows.find((x) => x.id === r.automation_id);
              const step = a ? findStep(a.steps, r.step_id) : null;
              const live = r.status === "waiting" || r.status === "running";
              return (
                <button key={r.id} className="ds-item cm-row au-run" onClick={() => setOpenRun(r)}>
                  <span className="ds-item-body">
                    <b>
                      {personOf(r)} <StatusPill status={live ? "active" : r.status === "failed" ? "failed" : "completed"} label={live ? "In progress" : r.status === "failed" ? "Problem" : STOP_LABELS[r.stop_reason] || "Done"} tone={live ? "info" : r.stop_reason === "replied" || r.stop_reason === "booked" ? "ok" : r.status === "failed" ? "bad" : "idle"} />
                    </b>
                    <small>
                      {a?.name || "Deleted automation"} · started {when(r.started_at)}
                    </small>
                    {live && step && (
                      <small className="au-next">
                        {r.waiting_for === "reply" ? "Waiting for a reply" : r.waiting_for === "text_hours" ? "Waiting for 8 AM to text" : "Next"}: {describeStep(step)}
                        {r.next_run_at ? ` · ${when(r.next_run_at)}` : ""}
                      </small>
                    )}
                  </span>
                  <Icon name="chevron" size={16} />
                </button>
              );
            })
          )}
        </section>
      )}

      {tab === "sources" && <LeadSources portalSlug={portalSlug} showToast={showToast} navigate={navigate} />}

      {picking && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Close" onClick={() => setPicking(false)} />
          <section className="ds-modal ds-modal-wide" role="dialog" aria-modal="true" aria-labelledby="au-pick-title">
            <h2 id="au-pick-title">New automation</h2>
            <p>Start from a ready-made one and change anything, or build your own.</p>
            <div className="au-template-grid">
              {templates(companyName).map((t) => (
                <button
                  key={t.key}
                  className="au-template"
                  onClick={() => {
                    setPicking(false);
                    setEditing({ ...t, enabled: false, time_zone: "America/New_York" });
                  }}
                >
                  <b>{t.name}</b>
                  <span>{t.description}</span>
                </button>
              ))}
              <button
                className="au-template"
                onClick={() => {
                  setPicking(false);
                  navigate("Reviews");
                }}
              >
                <b>Ask for Google reviews</b>
                <span>After a visit or job: up to 3 texts and 3 emails with your Google review link. Stops when they tap it. Set up in Reviews.</span>
              </button>
              <button
                className="au-template au-template-blank"
                onClick={() => {
                  setPicking(false);
                  setEditing({ name: "", trigger_type: "lead_created", trigger_config: {}, steps: [], stop_on_reply: true, stop_when_booked: true, allow_reentry: false, enabled: false, time_zone: "America/New_York" });
                }}
              >
                <b>Start from scratch</b>
                <span>Pick a trigger and add your own steps.</span>
              </button>
            </div>
            <div className="ds-form-actions">
              <button className="ds-btn ds-btn-ghost" onClick={() => setPicking(false)}>
                Cancel
              </button>
            </div>
          </section>
        </div>
      )}

      {editing && (
        <Editor
          key={editing.id || editing.key || "new"}
          start={editing}
          organizationId={organizationId}
          companyName={companyName}
          showToast={showToast}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}

      {openRun && (
        <RunDrawer
          run={openRun}
          automation={rows.find((x) => x.id === openRun.automation_id)}
          showToast={showToast}
          onClose={() => setOpenRun(null)}
          onChanged={() => {
            setOpenRun(null);
            load();
          }}
          navigate={navigate}
        />
      )}
    </section>
  );
}

function findStep(steps: Step[], id?: string | null): Step | null {
  let found: Step | null = null;
  const visit = (list: Step[]) => {
    for (const s of list || []) {
      if (found) return;
      if (s.id === id) found = s;
      if (s.type === "if") {
        visit(s.yes || []);
        visit(s.no || []);
      }
    }
  };
  if (id) visit(steps || []);
  return found;
}

// ---------------------------------------------------------------------------
// The builder

function Editor({ start, organizationId, companyName, showToast, onClose, onSaved }: { start: any; organizationId: string; companyName: string; showToast: (s: string) => void; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<any>(() => ({
    ...start,
    steps: cleanSteps(start.steps),
    trigger_config: start.trigger_config || {},
  }));
  const [openId, setOpenId] = useState<string | null>(null),
    [adding, setAdding] = useState<{ list: ListPath; index: number } | null>(null),
    [busy, setBusy] = useState(false),
    [confirmDelete, setConfirmDelete] = useState(false);
  const set = (patch: Record<string, unknown>) => setForm((f: any) => ({ ...f, ...patch }));
  const setSteps = (fn: (s: Step[]) => Step[]) => setForm((f: any) => ({ ...f, steps: fn(f.steps) }));
  const problem = automationProblem(form);
  const trigger = TRIGGERS.find((t) => t.key === form.trigger_type);

  const save = async (turnOn?: boolean) => {
    const enabled = turnOn ?? form.enabled;
    if (enabled && problem) return showToast(problem);
    if (!String(form.name || "").trim()) return showToast("Give the automation a name.");
    setBusy(true);
    const { trigger_type, trigger_config } = cleanTrigger(form.trigger_type, form.trigger_config);
    const row = {
      name: String(form.name).trim().slice(0, 120),
      enabled,
      trigger_type,
      trigger_config,
      steps: cleanSteps(form.steps),
      stop_on_reply: Boolean(form.stop_on_reply),
      stop_when_booked: Boolean(form.stop_when_booked),
      // Only sent once the reviews database update added the column.
      ...("stop_on_review" in form ? { stop_on_review: Boolean(form.stop_on_review) } : {}),
      allow_reentry: Boolean(form.allow_reentry),
      time_zone: form.time_zone || "America/New_York",
    };
    const { error } = form.id
      ? await db.from("automations").update(row).eq("id", form.id)
      : await db.from("automations").insert({ ...row, organization_id: organizationId });
    setBusy(false);
    if (error) return showToast(`Not saved: ${error.message}`);
    showToast(enabled ? `Saved. "${row.name}" is on.` : "Saved. It's off until you turn it on.");
    onSaved();
  };
  const remove = async () => {
    setBusy(true);
    const { error } = await db.from("automations").delete().eq("id", form.id);
    setBusy(false);
    if (error) return showToast(`Not deleted: ${error.message}`);
    showToast("Automation deleted.");
    onSaved();
  };

  const addStep = (type: string) => {
    if (!adding) return;
    const step = blankStep(type);
    setSteps((steps) => {
      const list = [...getList(steps, adding.list)];
      list.splice(adding.index, 0, step);
      return setList(steps, adding.list, list);
    });
    setAdding(null);
    if (!["stop", "if"].includes(type)) setOpenId(step.id);
  };

  const renderList = (list: Step[], listPath: ListPath): React.ReactNode => (
    <div className="au-list">
      {list.map((step, i) => {
        const path = [...listPath, i] as Path;
        const open = openId === step.id;
        return (
          <Fragment key={step.id}>
            <AddLine onClick={() => setAdding({ list: listPath, index: i })} />
            <div className={`au-step au-step-${step.type}${open ? " au-step-open" : ""}`}>
              <div className="au-step-head">
                <button className="au-step-title" onClick={() => setOpenId(open ? null : step.id)} aria-expanded={open}>
                  <span className="au-step-icon">
                    <Icon name={STEP_ICON[step.type] || "sparkle"} size={16} />
                  </span>
                  <span className="au-step-text">{describeStep(step) || "Step"}</span>
                </button>
                <div className="au-step-tools">
                  <button className="ds-btn ds-btn-ghost ds-btn-sm" aria-label="Move up" disabled={i === 0} onClick={() => setSteps((s) => { const l = [...getList(s, listPath)]; [l[i - 1], l[i]] = [l[i], l[i - 1]]; return setList(s, listPath, l); })}>
                    <Icon name="up" size={15} />
                  </button>
                  <button className="ds-btn ds-btn-ghost ds-btn-sm" aria-label="Move down" disabled={i === list.length - 1} onClick={() => setSteps((s) => { const l = [...getList(s, listPath)]; [l[i + 1], l[i]] = [l[i], l[i + 1]]; return setList(s, listPath, l); })}>
                    <Icon name="down" size={15} />
                  </button>
                  <button className="ds-btn ds-btn-ghost ds-btn-sm" aria-label="Delete step" onClick={() => setSteps((s) => setStep(s, path, null))}>
                    <Icon name="close" size={15} />
                  </button>
                </div>
              </div>
              {(open || step.type === "if") && (
                <StepFields step={step} companyName={companyName} onChange={(next) => setSteps((s) => setStep(s, path, next))} />
              )}
              {step.type === "if" && (
                <div className="au-branches">
                  <div className="au-branch au-branch-yes">
                    <span className="au-branch-label">Yes</span>
                    {renderList(step.yes || [], [...path, "yes"])}
                  </div>
                  <div className="au-branch au-branch-no">
                    <span className="au-branch-label">No</span>
                    {renderList(step.no || [], [...path, "no"])}
                  </div>
                </div>
              )}
            </div>
          </Fragment>
        );
      })}
      <AddLine last onClick={() => setAdding({ list: listPath, index: list.length })} />
    </div>
  );

  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={() => !busy && onClose()} />
      <section className="ds-modal ds-modal-wide cm-sheet au-editor" role="dialog" aria-modal="true" aria-labelledby="au-editor-title">
        <div className="ds-modal-head">
          <h2 id="au-editor-title">{form.id ? "Edit automation" : "New automation"}</h2>
          <button className="ds-btn ds-btn-ghost ds-btn-sm cm-sheet-close" onClick={onClose} aria-label="Close">
            <DrawerBack close={onClose} />
          </button>
        </div>

        <label className="ds-field">
          <span>Name</span>
          <input value={form.name || ""} maxLength={120} placeholder="New lead follow-up" onChange={(e) => set({ name: e.target.value })} />
        </label>

        <div className="au-trigger">
          <div className="au-trigger-head">
            <span className="au-step-icon au-trigger-icon">
              <Icon name="bolt" size={16} />
            </span>
            <b>When this happens</b>
          </div>
          <label className="ds-field">
            <span className="au-sr">Trigger</span>
            <select value={form.trigger_type} onChange={(e) => set({ trigger_type: e.target.value, trigger_config: {} })}>
              {["Leads", "Sales", "Jobs", "Other"].map((g) => (
                <optgroup key={g} label={g}>
                  {TRIGGERS.filter((t) => t.group === g).map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          {trigger?.help && <p className="cm-fine">{trigger.help}</p>}
          {form.trigger_type === "lead_created" && (
            <div className="au-chips" role="group" aria-label="Lead sources">
              <span className="cm-fine">From:</span>
              {LEAD_SOURCES.map((s) => {
                const list: string[] = form.trigger_config.sources || [];
                const on = !list.length || list.includes(s.key);
                return (
                  <button
                    key={s.key}
                    className={`au-chip${on ? " on" : ""}`}
                    aria-pressed={on}
                    onClick={() => {
                      const base = list.length ? list : LEAD_SOURCES.map((x) => x.key);
                      const next = on ? base.filter((k) => k !== s.key) : [...base, s.key];
                      set({ trigger_config: { ...form.trigger_config, sources: next.length === LEAD_SOURCES.length ? [] : next.length ? next : [s.key] } });
                    }}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          )}
          {form.trigger_type === "lead_stage" && (
            <label className="ds-field">
              <span>Stage</span>
              <select value={form.trigger_config.stage || "contacted"} onChange={(e) => set({ trigger_config: { stage: e.target.value } })}>
                {STAGES.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {form.trigger_type === "tag_added" && (
            <label className="ds-field">
              <span>Tag</span>
              <input value={form.trigger_config.tag || ""} maxLength={40} placeholder="Hot lead" onChange={(e) => set({ trigger_config: { tag: e.target.value } })} />
            </label>
          )}
        </div>

        <div className="au-flow">
          <b className="au-flow-title">Then do this</b>
          {form.steps.length === 0 && <p className="cm-fine">Add the first step: a text, an email, a wait or an alert.</p>}
          {renderList(form.steps, [])}
        </div>

        <div className="au-settings">
          <b>Stop it when</b>
          <label className="ds-check">
            <input type="checkbox" checked={Boolean(form.stop_on_reply)} onChange={(e) => set({ stop_on_reply: e.target.checked })} />
            They reply to a text (you take it from there in Inbox)
          </label>
          <label className="ds-check">
            <input type="checkbox" checked={Boolean(form.stop_when_booked)} onChange={(e) => set({ stop_when_booked: e.target.checked })} />
            They book or are lost (lead is Won or Lost, or the estimate is answered)
          </label>
          <label className="ds-check">
            <input type="checkbox" checked={Boolean(form.stop_on_review)} onChange={(e) => set({ stop_on_review: e.target.checked })} />
            They tap their review link or send private feedback (for steps with {"{review_link}"})
          </label>
          <label className="ds-check">
            <input type="checkbox" checked={Boolean(form.allow_reentry)} onChange={(e) => set({ allow_reentry: e.target.checked })} />
            Let the same person go through it again later
          </label>
          <label className="ds-field au-zone">
            <span>Texts go out 8 AM to 8 PM in</span>
            <select value={form.time_zone || "America/New_York"} onChange={(e) => set({ time_zone: e.target.value })}>
              {ZONES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l} time
                </option>
              ))}
            </select>
          </label>
          <p className="cm-fine">
            Texts only go to people who agreed to texts from you (your quote form’s text box, a consent box on your Facebook form, or a customer who said yes) and never after STOP. Everyone else still gets your emails and you still get alerts. For deals and promotions, use Campaigns.
          </p>
        </div>

        {problem && <p className="cm-bad">{problem}</p>}
        <div className="ds-form-actions au-actions">
          {form.id &&
            (confirmDelete ? (
              <button className="ds-btn ds-btn-danger" disabled={busy} onClick={remove}>
                Yes, delete it
              </button>
            ) : (
              <button className="ds-btn ds-btn-ghost au-delete" onClick={() => setConfirmDelete(true)}>
                Delete
              </button>
            ))}
          <span className="au-spacer" />
          <button className="ds-btn" disabled={busy} onClick={() => save()}>
            {form.enabled ? "Save" : "Save, keep off"}
          </button>
          {!form.enabled && (
            <button className="ds-btn ds-btn-primary" disabled={busy || Boolean(problem)} onClick={() => save(true)}>
              Save and turn on
            </button>
          )}
        </div>

        {adding && (
          <div className="ds-modal-layer au-add-layer">
            <button className="ds-modal-backdrop" aria-label="Close" onClick={() => setAdding(null)} />
            <section className="ds-modal" role="dialog" aria-modal="true" aria-labelledby="au-add-title">
              <h2 id="au-add-title">Add a step</h2>
              <div className="au-add-grid">
                {STEP_TYPES.map((t) => (
                  <button key={t.key} className="au-add-option" onClick={() => addStep(t.key)}>
                    <Icon name={t.icon} size={18} />
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="ds-form-actions">
                <button className="ds-btn ds-btn-ghost" onClick={() => setAdding(null)}>
                  Cancel
                </button>
              </div>
            </section>
          </div>
        )}
      </section>
    </div>
  );
}

function AddLine({ onClick, last }: { onClick: () => void; last?: boolean }) {
  return (
    <div className={`au-add${last ? " au-add-last" : ""}`}>
      <button className="au-add-btn" onClick={onClick} aria-label="Add a step here">
        <Icon name="plus" size={14} />
        {last && <span>Add step</span>}
      </button>
    </div>
  );
}

function MergeChips({ onPick }: { onPick: (field: string) => void }) {
  return (
    <div className="au-merge" aria-label="Insert a field">
      {MERGE_FIELDS.map(([f, label]) => (
        <button key={f} type="button" className="au-chip" title={label} onClick={() => onPick(f)}>
          {f}
        </button>
      ))}
    </div>
  );
}

function StepFields({ step, companyName, onChange }: { step: Step; companyName: string; onChange: (s: Step) => void }) {
  const set = (patch: Partial<Step>) => onChange({ ...step, ...patch });
  const sample = { ...SAMPLE, company: companyName, quote_link: "…/quote/your-company" };
  switch (step.type) {
    case "send_text": {
      const preview = finalText(fillTemplate(step.body || "", sample), companyName);
      return (
        <div className="au-fields">
          <label className="ds-field">
            <span>Text</span>
            <textarea rows={3} maxLength={640} value={step.body || ""} onChange={(e) => set({ body: e.target.value })} />
          </label>
          <MergeChips onPick={(f) => set({ body: `${step.body || ""}${(step.body || "").endsWith(" ") || !step.body ? "" : " "}${f}` })} />
          <div className="cm-bubble au-bubble">{preview}</div>
          <p className="cm-fine">Your company name starts the text and “Reply STOP to opt out.” ends it, so carriers deliver it.</p>
        </div>
      );
    }
    case "send_email":
      return (
        <div className="au-fields">
          <label className="ds-field">
            <span>Subject</span>
            <input maxLength={160} value={step.subject || ""} onChange={(e) => set({ subject: e.target.value })} />
          </label>
          <label className="ds-field">
            <span>Message</span>
            <textarea rows={6} maxLength={5000} value={step.body || ""} onChange={(e) => set({ body: e.target.value })} />
          </label>
          <MergeChips onPick={(f) => set({ body: `${step.body || ""}${f}` })} />
          <p className="cm-fine">Sent from your company name. Replies go to your support email.</p>
        </div>
      );
    case "wait":
    case "wait_reply":
      return (
        <div className="au-fields au-inline">
          <label className="ds-field">
            <span>{step.type === "wait" ? "Wait" : "Wait up to"}</span>
            <input type="number" inputMode="numeric" min={1} max={999} value={step.amount || 1} onChange={(e) => set({ amount: Math.max(1, Math.min(999, Number(e.target.value) || 1)) })} />
          </label>
          <label className="ds-field">
            <span className="au-sr">Unit</span>
            <select value={step.unit || "days"} onChange={(e) => set({ unit: e.target.value as Step["unit"] })}>
              <option value="minutes">minutes</option>
              <option value="hours">hours</option>
              <option value="days">days</option>
            </select>
          </label>
          {step.type === "wait_reply" && <p className="cm-fine">Moves on as soon as they text back, or when the time is up. Follow it with an If “They replied by text” step. Works best with “Stop when they reply” turned off.</p>}
        </div>
      );
    case "if":
      return (
        <div className="au-fields au-inline">
          <label className="ds-field">
            <span>If</span>
            <select value={step.condition || "replied"} onChange={(e) => set({ condition: e.target.value, value: e.target.value === "stage_is" ? "won" : "" })}>
              {CONDITIONS.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          {step.condition === "stage_is" && (
            <label className="ds-field">
              <span>Stage</span>
              <select value={step.value || "won"} onChange={(e) => set({ value: e.target.value })}>
                {STAGES.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {step.condition === "has_tag" && (
            <label className="ds-field">
              <span>Tag</span>
              <input maxLength={40} value={step.value || ""} onChange={(e) => set({ value: e.target.value })} />
            </label>
          )}
        </div>
      );
    case "add_tag":
    case "remove_tag":
      return (
        <div className="au-fields">
          <label className="ds-field">
            <span>Tag</span>
            <input maxLength={40} value={step.tag || ""} placeholder="Hot lead" onChange={(e) => set({ tag: e.target.value })} />
          </label>
        </div>
      );
    case "move_stage":
      return (
        <div className="au-fields">
          <label className="ds-field">
            <span>Move the lead to</span>
            <select value={step.stage || "contacted"} onChange={(e) => set({ stage: e.target.value })}>
              {STAGES.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      );
    case "notify_team":
      return (
        <div className="au-fields">
          <label className="ds-field">
            <span>Alert (bell, plus email or text if your team has those on)</span>
            <textarea rows={2} maxLength={300} value={step.body || ""} placeholder="Call {first_name} at {phone}" onChange={(e) => set({ body: e.target.value })} />
          </label>
          <MergeChips onPick={(f) => set({ body: `${step.body || ""}${f}` })} />
        </div>
      );
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// One person's run

function RunDrawer({ run, automation, showToast, onClose, onChanged, navigate }: { run: any; automation: any; showToast: (s: string) => void; onClose: () => void; onChanged: () => void; navigate: (s: string) => void }) {
  const [log, setLog] = useState<any[] | null>(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    db.from("automation_run_log")
      .select("*")
      .eq("run_id", run.id)
      .order("id", { ascending: true })
      .then(({ data }) => setLog(data || []));
  }, [run.id]);
  const live = run.status === "waiting" || run.status === "running";
  const step = automation ? findStep(automation.steps, run.step_id) : null;
  const stop = async () => {
    setBusy(true);
    const { error } = await db.rpc("care_admin_stop_automation_run", { p_run_id: run.id });
    setBusy(false);
    if (error) return showToast(`Not stopped: ${error.message}`);
    showToast("Stopped. Nothing else will be sent to them from this automation.");
    onChanged();
  };
  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={onClose} />
      <aside className="ds-drawer" role="dialog" aria-modal="true" aria-labelledby="au-run-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-drawer-close" onClick={onClose} aria-label="Close">
          <DrawerBack close={onClose} />
        </button>
        <div className="ds-drawer-body">
          <div className="ds-drawer-head">
            <h2 id="au-run-title">{personOf(run)}</h2>
            <p>
              {automation?.name || "Deleted automation"} · started {when(run.started_at)}
            </p>
            <p>{run.phone || run.leads?.phone || run.members?.phone || ""}</p>
          </div>
          {live ? (
            <p className="au-status">
              {run.waiting_for === "reply" ? "Waiting for a reply" : run.waiting_for === "text_hours" ? "Waiting for 8 AM to text" : "Next step"}: {step ? describeStep(step) : "…"}
              {run.next_run_at ? ` (${when(run.next_run_at)})` : ""}
            </p>
          ) : (
            <p className="au-status">
              {STOP_LABELS[run.stop_reason] || (run.status === "failed" ? "Stopped after a problem" : "Done")}
              {run.finished_at ? ` · ${when(run.finished_at)}` : ""}
              {run.last_error ? `. ${String(run.last_error).replace(/^\[\d+\]\s*/, "")}` : ""}
            </p>
          )}
          <ol className="au-log">
            {(log || []).map((l) => (
              <li key={l.id} className={`au-log-${l.status}`}>
                <span>{l.detail}</span>
                <small>{when(l.created_at)}</small>
              </li>
            ))}
            {log && !log.length && <li className="au-log-waiting"><span>Nothing has run yet.</span></li>}
          </ol>
          <div className="ds-form-actions">
            {run.lead_id && (
              <button className="ds-btn" onClick={() => navigate("Leads")}>
                Open Leads
              </button>
            )}
            {(run.phone || run.leads?.phone || run.members?.phone) && (
              <button className="ds-btn" onClick={() => navigate("Inbox")}>
                Open Inbox
              </button>
            )}
            {live && (
              <button className="ds-btn ds-btn-danger" disabled={busy} onClick={stop}>
                Stop for this person
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lead sources

function copy(text: string, showToast: (s: string) => void, what = "Link") {
  navigator.clipboard?.writeText(text).then(
    () => showToast(`${what} copied.`),
    () => showToast("Copy didn't work. Press and hold to copy it."),
  );
}

function LeadSources({ portalSlug, showToast, navigate }: { portalSlug: string; showToast: (s: string) => void; navigate: (s: string) => void }) {
  const [fb, setFb] = useState<any>(null),
    [hook, setHook] = useState<any>(null),
    [newLink, setNewLink] = useState(""),
    [busy, setBusy] = useState(""),
    [fbError, setFbError] = useState("");
  const load = async () => {
    const [status, { data }] = await Promise.all([intake({ action: "facebook_status" }), db.from("organization_lead_webhooks").select("key_hint,created_at,last_used_at,leads_count").maybeSingle()]);
    if (status.error) setFbError(status.error);
    else {
      setFbError("");
      setFb(status.data);
    }
    setHook(data || null);
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads from the server
    load();
  }, []);
  // Coming back from Facebook (back button, app switch or a failed sign-in)
  // can restore this page with the button still "busy": free it again.
  useEffect(() => {
    const reset = () => setBusy((b) => (b === "fb" ? "" : b));
    const onVisible = () => document.visibilityState === "visible" && reset();
    window.addEventListener("pageshow", reset);
    window.addEventListener("focus", reset);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("pageshow", reset);
      window.removeEventListener("focus", reset);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  const connect = async () => {
    setBusy("fb");
    const { data, error } = await intake<{ url: string }>({ action: "facebook_start" });
    if (error || !data?.url) {
      setBusy("");
      return showToast(error || "Facebook couldn't be opened.");
    }
    window.location.href = data.url;
    // If Facebook never opens (or the app stays on this page), let them tap again.
    window.setTimeout(() => setBusy((b) => (b === "fb" ? "" : b)), 8000);
  };
  const disconnect = async (pageId: string) => {
    setBusy(pageId);
    const { error } = await intake({ action: "facebook_disconnect", page_id: pageId });
    setBusy("");
    if (error) return showToast(error);
    showToast("Facebook Page disconnected. New Facebook leads won't come in anymore.");
    load();
  };
  const makeLink = async () => {
    setBusy("link");
    const { data, error } = await intake<{ url: string }>({ action: "lead_link" });
    setBusy("");
    if (error || !data?.url) return showToast(error || "The link couldn't be made.");
    setNewLink(data.url);
    load();
  };
  const formUrl = quoteFormUrl(portalSlug);
  const sampleForm = newLink
    ? `<form action="${newLink}" method="post">
  <input name="name" placeholder="Name" required>
  <input name="phone" placeholder="Phone" required>
  <input name="email" placeholder="Email">
  <input name="address" placeholder="Address">
  <textarea name="message" placeholder="What do you need cleaned?"></textarea>
  <label><input type="checkbox" name="sms_consent" value="yes"> Text me about my quote. Msg & data rates may apply. Reply STOP to opt out.</label>
  <input type="hidden" name="redirect" value="https://your-site.com/thank-you">
  <button>Get my quote</button>
</form>`
    : "";

  return (
    <div className="au-sources">
      <section className="ds-card au-source">
        <div className="au-source-head">
          <span className="au-source-icon au-fb">
            <Icon name="facebook" size={20} />
          </span>
          <div>
            <h2>Facebook lead forms</h2>
            <p>Leads from your Facebook and Instagram lead ads come straight in, usually within seconds. No Zapier, nothing to pay.</p>
          </div>
        </div>
        {fbError && <p className="cm-bad">{fbError}</p>}
        {fb && !fb.configured && <p className="ds-callout cm-warn">Facebook connections are being switched on for ReWash Club. This button starts working as soon as that’s done.</p>}
        {(fb?.pages || []).map((p: any) => (
          <div key={p.page_id} className="au-page-row">
            <span className="ds-item-body">
              <b>
                {p.page_name || "Facebook Page"} <StatusPill status={p.status === "active" ? "active" : "failed"} label={p.status === "active" ? "Connected" : "Needs attention"} />
              </b>
              <small>
                {p.leads_count ? `${p.leads_count} lead${p.leads_count === 1 ? "" : "s"} so far` : "No leads yet"}
                {p.last_lead_at ? ` · last ${when(p.last_lead_at)}` : ""}
              </small>
              {p.last_error && <small className="cm-bad">{p.last_error}</small>}
            </span>
            <button className="ds-btn ds-btn-sm ds-btn-ghost" disabled={busy === p.page_id} onClick={() => disconnect(p.page_id)}>
              Disconnect
            </button>
          </div>
        ))}
        <div className="cm-status-actions">
          <button className="ds-btn ds-btn-primary" disabled={busy === "fb" || (fb && !fb.configured)} onClick={connect}>
            <Icon name="facebook" size={16} /> {fb?.pages?.length ? "Connect another Page" : "Connect Facebook"}
          </button>
        </div>
        <p className="cm-fine">
          You sign in with Facebook and pick your business Page. You need to be an admin of the Page. To text Facebook leads automatically, add a custom consent checkbox to your lead form (Facebook calls it a “custom disclaimer”) that says they agree to get texts from you. Without it, they still get your emails and you still get alerted.
        </p>
      </section>

      <section className="ds-card au-source">
        <div className="au-source-head">
          <span className="au-source-icon">
            <Icon name="clipboard" size={20} />
          </span>
          <div>
            <h2>Your quote request form</h2>
            <p>A ready-made form for your website, Google profile, or a Facebook button. Every request starts your “New lead” automations.</p>
          </div>
        </div>
        <code className="au-url">{formUrl}</code>
        <div className="cm-status-actions">
          <button className="ds-btn ds-btn-sm" onClick={() => copy(formUrl, showToast)}>
            Copy link
          </button>
          <button className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => navigate("Leads")}>
            Open Leads
          </button>
        </div>
      </section>

      <section className="ds-card au-source">
        <div className="au-source-head">
          <span className="au-source-icon">
            <Icon name="link" size={20} />
          </span>
          <div>
            <h2>Website lead link</h2>
            <p>Already have a form on your own website? Point it at this private link and its leads come in here too. Works with any website builder or app that can send a form.</p>
          </div>
        </div>
        {hook && !newLink && (
          <p className="cm-fine">
            Your link ends in …{hook.key_hint}. {hook.leads_count ? `${hook.leads_count} lead${hook.leads_count === 1 ? "" : "s"} so far` : "No leads yet"}
            {hook.last_used_at ? `, last ${when(hook.last_used_at)}` : ""}. For safety the full link is only shown once; make a new one if you lost it.
          </p>
        )}
        {newLink && (
          <>
            <p className="cm-fine">Here’s your link. Copy it now: it won’t be shown again. Anyone with it can send you leads, so only put it in your own website.</p>
            <code className="au-url">{newLink}</code>
            <div className="cm-status-actions">
              <button className="ds-btn ds-btn-sm ds-btn-primary" onClick={() => copy(newLink, showToast)}>
                Copy link
              </button>
              <button className="ds-btn ds-btn-sm" onClick={() => copy(sampleForm, showToast, "Form code")}>
                Copy a sample form
              </button>
            </div>
            <p className="cm-fine">
              Fields it understands: name (or first_name and last_name), phone, email, address, city, state, zip, services, message, source, and sms_consent (only when the person ticked a box agreeing to texts). Add redirect to send people to your thank-you page.
            </p>
          </>
        )}
        <div className="cm-status-actions">
          <button className="ds-btn ds-btn-sm" disabled={busy === "link"} onClick={makeLink}>
            {hook ? "Make a new link (the old one stops working)" : "Make my lead link"}
          </button>
        </div>
      </section>
    </div>
  );
}
