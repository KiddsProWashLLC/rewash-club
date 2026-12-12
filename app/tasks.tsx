"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Tasks and reminders: "Call Mrs. Smith back Tuesday". A task has a due date
// (and optional time), can be about a customer or a lead, and can be assigned
// to you or someone on the team. TasksCard sits on a customer, member or lead;
// TasksAdmin is the Tasks screen with everything that's due.
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { Card, Empty, PageHead, Stat } from "./theme/ui";
import { openRecord, useOpenTarget } from "./admin-links";
import { useTechnicians } from "./technicians";
import { companyTimeZone } from "./company-time.mjs";
import "./theme/tasks.css";

export const TASKS_SQL_HINT = "Tasks need the database update. Run supabase/migrations/20270113100000_crm_basics.sql in Supabase, then refresh.";
const missing = (msg?: string) => /crm_tasks/i.test(msg || "") && /(does not exist|schema cache|relation)/i.test(msg || "");

export const todayKeyTz = () => new Date().toLocaleDateString("en-CA", { timeZone: companyTimeZone() });
import { addDays, dueBucket, dueLabel } from "./task-math";
export { dueBucket, dueLabel };

async function me() {
  const { data } = await db.auth.getUser();
  const u = data?.user;
  return { id: u?.id || null, name: String(u?.user_metadata?.full_name || u?.user_metadata?.name || u?.email || "").trim() || null };
}

type Draft = { title: string; due_on: string; due_time: string; assign: string; notes: string };
const blank = (today: string): Draft => ({ title: "", due_on: today, due_time: "", assign: "me", notes: "" });

/** The add/edit form. assign is "me", "" (anyone) or "tech:<technician id>". */
function TaskForm({
  organizationId,
  initial,
  memberId,
  leadId,
  onDone,
  onCancel,
  showToast,
}: {
  organizationId: string;
  initial?: any;
  memberId?: string | null;
  leadId?: string | null;
  onDone: () => void;
  onCancel: () => void;
  showToast: (s: string) => void;
}) {
  const today = todayKeyTz();
  const techs = useTechnicians(organizationId).filter((t) => t.active && t.auth_user_id);
  const [d, setD] = useState<Draft>(() =>
    initial
      ? {
          title: initial.title || "",
          due_on: initial.due_on || "",
          due_time: initial.due_time ? String(initial.due_time).slice(0, 5) : "",
          assign: initial.assigned_to ? `user:${initial.assigned_to}` : "",
          notes: initial.notes || "",
        }
      : blank(today),
  );
  const [busy, setBusy] = useState(false),
    [myId, setMyId] = useState<string | null>(null);
  useEffect(() => {
    void me().then((u) => setMyId(u.id));
  }, []);
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const save = async () => {
    if (!d.title.trim()) return showToast("Add what needs doing.");
    setBusy(true);
    const who = await me();
    let assigned_to: string | null = null,
      assigned_name: string | null = null;
    if (d.assign === "me" || d.assign === `user:${who.id}`) {
      assigned_to = who.id;
      assigned_name = who.name;
    } else if (d.assign.startsWith("user:")) {
      assigned_to = d.assign.slice(5);
      assigned_name = techs.find((t) => t.auth_user_id === assigned_to)?.full_name || initial?.assigned_name || null;
    }
    const row: any = {
      title: d.title.trim(),
      notes: d.notes.trim() || null,
      due_on: d.due_on || null,
      due_time: d.due_on && d.due_time ? d.due_time : null,
      assigned_to,
      assigned_name,
    };
    const { error } = initial?.id
      ? await db.from("crm_tasks").update(row).eq("id", initial.id)
      : await db.from("crm_tasks").insert({ ...row, organization_id: organizationId, member_id: memberId || null, lead_id: leadId || null, created_by_name: who.name });
    setBusy(false);
    if (error) return showToast(missing(error.message) ? TASKS_SQL_HINT : `Task not saved: ${error.message}`);
    showToast(initial?.id ? "Task updated." : "Task added.");
    onDone();
  };
  const quick: [string, string][] = [
    ["Today", today],
    ["Tomorrow", addDays(today, 1)],
    ["In 3 days", addDays(today, 3)],
    ["Next week", addDays(today, 7)],
  ];
  return (
    <form
      className="tk-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="ds-field">
        What needs doing?
        <input autoFocus /* eslint-disable-line jsx-a11y/no-autofocus -- opened by Add task */ value={d.title} maxLength={300} placeholder="Call back about the roof quote" onChange={(e) => set({ title: e.target.value })} />
      </label>
      <div className="tk-quick" role="group" aria-label="Due">
        {quick.map(([label, key]) => (
          <button type="button" key={label} aria-pressed={d.due_on === key} onClick={() => set({ due_on: key })}>
            {label}
          </button>
        ))}
        <button type="button" aria-pressed={!d.due_on} onClick={() => set({ due_on: "", due_time: "" })}>
          No date
        </button>
      </div>
      <div className="ds-form-grid">
        <label className="ds-field">
          Due date
          <input type="date" value={d.due_on} onChange={(e) => set({ due_on: e.target.value })} />
        </label>
        <label className="ds-field">
          Time (optional)
          <input type="time" value={d.due_time} disabled={!d.due_on} onChange={(e) => set({ due_time: e.target.value })} />
        </label>
        <label className="ds-field wide">
          Assigned to
          <select value={d.assign === `user:${myId}` ? "me" : d.assign} onChange={(e) => set({ assign: e.target.value })}>
            <option value="me">Me</option>
            <option value="">Anyone on the team</option>
            {techs
              .filter((t) => t.auth_user_id !== myId)
              .map((t) => (
                <option key={t.id} value={`user:${t.auth_user_id}`}>
                  {t.full_name}
                </option>
              ))}
            {initial?.assigned_to && initial.assigned_to !== myId && !techs.some((t) => t.auth_user_id === initial.assigned_to) && (
              <option value={`user:${initial.assigned_to}`}>{initial.assigned_name || "Someone else"}</option>
            )}
          </select>
        </label>
        <label className="ds-field wide">
          Notes (optional)
          <textarea rows={2} value={d.notes} onChange={(e) => set({ notes: e.target.value })} />
        </label>
      </div>
      <div className="ds-form-actions">
        <button type="button" className="ds-btn" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button className="ds-btn ds-btn-primary" disabled={busy || !d.title.trim()}>
          {busy ? "Saving…" : initial?.id ? "Save task" : "Add task"}
        </button>
      </div>
    </form>
  );
}

function TaskRow({
  t,
  today,
  showToast,
  onChanged,
  onEdit,
  showWho,
  navigate,
}: {
  t: any;
  today: string;
  showToast: (s: string) => void;
  onChanged: () => void;
  onEdit: () => void;
  showWho?: boolean;
  navigate?: (section: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const done = Boolean(t.done_at);
  const toggle = async () => {
    setBusy(true);
    const who = done ? null : (await me()).name;
    const { error } = await db
      .from("crm_tasks")
      .update({ done_at: done ? null : new Date().toISOString(), done_by_name: who })
      .eq("id", t.id);
    setBusy(false);
    if (error) return showToast(`Task not updated: ${error.message}`);
    showToast(done ? "Task reopened." : "Task done.");
    onChanged();
  };
  const remove = async () => {
    if (!window.confirm(`Delete the task "${t.title}"?`)) return;
    const { error } = await db.from("crm_tasks").delete().eq("id", t.id);
    if (error) return showToast(`Task not deleted: ${error.message}`);
    showToast("Task deleted.");
    onChanged();
  };
  const bucket = dueBucket(t.due_on, today);
  const who = t.members ? `${t.members.first_name || ""} ${t.members.last_name || ""}`.trim() : t.leads ? `${t.leads.first_name || ""} ${t.leads.last_name || ""}`.trim() : "";
  return (
    <li className={`tk-row${done ? " is-done" : ""} is-${bucket}`}>
      <button type="button" className="tk-check" aria-label={done ? `Mark "${t.title}" not done` : `Mark "${t.title}" done`} aria-pressed={done} disabled={busy} onClick={() => void toggle()}>
        {done && <Icon name="check" size={14} />}
      </button>
      <div className="tk-body">
        <b>{t.title}</b>
        <small>
          <span className="tk-due">{done ? `Done${t.done_by_name ? ` by ${t.done_by_name}` : ""}` : dueLabel(t, today)}</span>
          {t.assigned_name && <span>· {t.assigned_name}</span>}
          {showWho && who && navigate && (
            <span>
              {"· "}
              <button
                type="button"
                className="ds-link tk-who"
                onClick={() =>
                  openRecord(navigate, t.lead_id && !t.member_id ? { section: "Leads", recordId: t.lead_id } : { section: t.members?.customer_type === "one_time" ? "Customers" : "Members", memberId: t.member_id, tab: "Tasks" })
                }
              >
                {who}
              </button>
            </span>
          )}
        </small>
        {t.notes && <p className="tk-notes">{t.notes}</p>}
      </div>
      <div className="tk-actions">
        <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm" onClick={onEdit}>
          Edit
        </button>
        <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn" aria-label={`Delete "${t.title}"`} onClick={() => void remove()}>
          <Icon name="close" size={15} />
        </button>
      </div>
    </li>
  );
}

/** Tasks about one customer/member (memberId) or one lead (leadId). compact: open tasks only, hidden when there are none. */
export function TasksCard({
  organizationId,
  memberId,
  leadId,
  showToast,
  compact,
  startAdding,
  onChanged,
}: {
  organizationId: string;
  memberId?: string;
  leadId?: string;
  showToast: (s: string) => void;
  compact?: boolean;
  startAdding?: boolean;
  onChanged?: () => void;
  navigate?: (section: string) => void;
}) {
  const [rows, setRows] = useState<any[] | null>(null),
    [adding, setAdding] = useState(Boolean(startAdding)),
    [editing, setEditing] = useState<any>(null),
    [showDone, setShowDone] = useState(false),
    [needsSql, setNeedsSql] = useState(false);
  const today = todayKeyTz();
  const load = async () => {
    let q = db.from("crm_tasks").select("*").eq("organization_id", organizationId);
    q = memberId ? q.eq("member_id", memberId) : q.eq("lead_id", leadId || "");
    const { data, error } = await q.order("done_at", { ascending: true, nullsFirst: true }).order("due_on", { ascending: true, nullsFirst: false }).limit(200);
    if (error) {
      setNeedsSql(missing(error.message));
      setRows([]);
      return;
    }
    setRows(data || []);
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load from the database
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId, memberId, leadId]);
  const changed = () => {
    setAdding(false);
    setEditing(null);
    void load();
    onChanged?.();
  };
  const open = (rows || []).filter((t) => !t.done_at),
    done = (rows || []).filter((t) => t.done_at);
  if (compact && (!open.length || needsSql)) return null;
  return (
    <Card
      title={compact ? "Open tasks" : "Tasks"}
      meta={open.length ? `${open.length} open` : undefined}
      className="tk-card"
      actions={
        !adding && !editing && !compact ? (
          <button className="ds-btn ds-btn-sm" onClick={() => setAdding(true)}>
            <Icon name="plus" size={15} /> Add task
          </button>
        ) : undefined
      }
    >
      {needsSql ? (
        <p className="ds-note">{TASKS_SQL_HINT}</p>
      ) : (
        <>
          {(adding || editing) && (
            <TaskForm
              organizationId={organizationId}
              initial={editing}
              memberId={memberId}
              leadId={leadId}
              showToast={showToast}
              onDone={changed}
              onCancel={() => {
                setAdding(false);
                setEditing(null);
              }}
            />
          )}
          {rows === null ? (
            <p className="ds-note">Loading tasks…</p>
          ) : open.length ? (
            <ul className="tk-list">
              {open.map((t) => (
                <TaskRow key={t.id} t={t} today={today} showToast={showToast} onChanged={changed} onEdit={() => setEditing(t)} />
              ))}
            </ul>
          ) : (
            !adding && <p className="ds-note">Nothing to do. Add a task to get a reminder, like “Call back Tuesday about the roof”.</p>
          )}
          {!compact && done.length > 0 && (
            <>
              <button type="button" className="ds-link tk-done-toggle" onClick={() => setShowDone(!showDone)}>
                {showDone ? "Hide" : "Show"} {done.length} done
              </button>
              {showDone && (
                <ul className="tk-list">
                  {done.map((t) => (
                    <TaskRow key={t.id} t={t} today={today} showToast={showToast} onChanged={changed} onEdit={() => setEditing(t)} />
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </Card>
  );
}

const GROUPS: [ReturnType<typeof dueBucket>, string][] = [
  ["overdue", "Overdue"],
  ["today", "Today"],
  ["tomorrow", "Tomorrow"],
  ["week", "This week"],
  ["later", "Later"],
  ["none", "No due date"],
];

/** The Tasks screen: everything due, grouped by when. */
export default function TasksAdmin({ organizationId, showToast, navigate }: { organizationId: string; showToast: (s: string) => void; navigate: (section: string) => void }) {
  const [rows, setRows] = useState<any[] | null>(null),
    [who, setWho] = useState<"mine" | "all">(() => (typeof window !== "undefined" && sessionStorage.getItem("rewash:tasks-who") === "all" ? "all" : "mine")),
    [showDone, setShowDone] = useState(false),
    [adding, setAdding] = useState(false),
    [editing, setEditing] = useState<any>(null),
    [needsSql, setNeedsSql] = useState(false),
    [myId, setMyId] = useState<string | null>(null);
  const today = todayKeyTz();
  const load = async () => {
    const [{ data, error }, u] = await Promise.all([
      db
        .from("crm_tasks")
        .select("*,members(first_name,last_name,customer_type),leads(first_name,last_name)")
        .eq("organization_id", organizationId)
        .order("due_on", { ascending: true, nullsFirst: false })
        .order("created_at", { ascending: true })
        .limit(1000),
      me(),
    ]);
    setMyId(u.id);
    if (error) {
      setNeedsSql(missing(error.message));
      if (!missing(error.message)) showToast(`Tasks could not be loaded: ${error.message}`);
      setRows([]);
      return;
    }
    setRows(data || []);
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load from the database
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);
  useEffect(() => {
    sessionStorage.setItem("rewash:tasks-who", who);
  }, [who]);
  // Quick-create (+) > Task opens the form.
  useOpenTarget("Tasks", rows !== null, (target) => {
    if (target.create) setAdding(true);
  });
  const mine = (t: any) => !t.assigned_to || t.assigned_to === myId;
  const shown = useMemo(() => (rows || []).filter((t) => (who === "all" || mine(t)) && Boolean(t.done_at) === showDone), [rows, who, showDone, myId]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = (rows || []).filter((t) => !t.done_at);
  const myOpen = open.filter(mine);
  const overdue = myOpen.filter((t) => dueBucket(t.due_on, today) === "overdue").length,
    dueToday = myOpen.filter((t) => dueBucket(t.due_on, today) === "today").length;
  const changed = () => {
    setAdding(false);
    setEditing(null);
    void load();
  };
  const doneShown = showDone ? [...shown].sort((a, b) => String(b.done_at).localeCompare(String(a.done_at))).slice(0, 100) : [];
  return (
    <section className="ds-page tk-page">
      <PageHead
        title="Tasks"
        subtitle="To-dos and reminders for you and your team."
        actions={
          <button className="ds-btn ds-btn-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" size={16} /> Add task
          </button>
        }
      />
      <div className="ds-stats">
        <Stat label="Overdue" value={overdue} sub="Yours or anyone's" tone={overdue ? "bad" : undefined} />
        <Stat label="Due today" value={dueToday} sub="Yours or anyone's" />
        <Stat label="Open" value={open.length} sub="Whole team" onClick={() => setWho("all")} />
      </div>
      {needsSql ? (
        <Card>
          <p className="ds-note">{TASKS_SQL_HINT}</p>
        </Card>
      ) : (
        <section className="ds-card ds-card-flush">
          <div className="ds-toolbar">
            <div className="ds-seg" role="group" aria-label="Whose tasks">
              <button type="button" aria-pressed={who === "mine"} onClick={() => setWho("mine")}>
                Mine + anyone
              </button>
              <button type="button" aria-pressed={who === "all"} onClick={() => setWho("all")}>
                Whole team
              </button>
            </div>
            <div className="ds-seg" role="group" aria-label="Open or done">
              <button type="button" aria-pressed={!showDone} onClick={() => setShowDone(false)}>
                To do
              </button>
              <button type="button" aria-pressed={showDone} onClick={() => setShowDone(true)}>
                Done
              </button>
            </div>
          </div>
          {(adding || editing) && (
            <div className="tk-form-wrap">
              <TaskForm
                organizationId={organizationId}
                initial={editing}
                memberId={editing?.member_id}
                leadId={editing?.lead_id}
                showToast={showToast}
                onDone={changed}
                onCancel={() => {
                  setAdding(false);
                  setEditing(null);
                }}
              />
            </div>
          )}
          {rows === null ? (
            <Empty>Loading tasks…</Empty>
          ) : !shown.length ? (
            <Empty>{showDone ? "No finished tasks yet." : "You're all caught up. Add a task to get a reminder."}</Empty>
          ) : showDone ? (
            <ul className="tk-list tk-list-page">
              {doneShown.map((t) => (
                <TaskRow key={t.id} t={t} today={today} showToast={showToast} onChanged={changed} onEdit={() => setEditing(t)} showWho navigate={navigate} />
              ))}
            </ul>
          ) : (
            GROUPS.map(([key, label]) => {
              const list = shown.filter((t) => dueBucket(t.due_on, today) === key);
              if (!list.length) return null;
              return (
                <div key={key} className={`tk-group is-${key}`}>
                  <h3>
                    {label} <span>{list.length}</span>
                  </h3>
                  <ul className="tk-list tk-list-page">
                    {list.map((t) => (
                      <TaskRow key={t.id} t={t} today={today} showToast={showToast} onChanged={changed} onEdit={() => setEditing(t)} showWho navigate={navigate} />
                    ))}
                  </ul>
                </div>
              );
            })
          )}
        </section>
      )}
    </section>
  );
}

/** Open tasks due today or earlier for this login (for a dashboard tile or badge). */
export async function countDueTasks(organizationId: string): Promise<number | null> {
  const u = await me();
  const { count, error } = await db
    .from("crm_tasks")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .is("done_at", null)
    .lte("due_on", todayKeyTz())
    .or(`assigned_to.is.null,assigned_to.eq.${u.id}`);
  return error ? null : count || 0;
}
