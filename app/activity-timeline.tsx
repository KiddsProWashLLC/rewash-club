"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// One feed of everything that happened with a customer, newest first:
// texts, notes, estimates sent / opened / approved, jobs, invoices, payments,
// visits, plan agreements, touch-ups, tasks, files and status changes.
// Built from rows that already exist, so it fills in for past customers too.
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { Card } from "./theme/ui";
import { openRecord } from "./admin-links";
import { ACTIVITY_FILTERS, buildActivity, dayHeading, type ActivityEvent, type ActivitySources } from "./activity-math";
import "./theme/activity.css";

const PAGE = 40;

async function loadSources(memberId: string): Promise<ActivitySources> {
  // Every source is optional: a table that doesn't exist yet (SQL not run)
  // or a column this company's database doesn't have just leaves a gap.
  const get = async (q: PromiseLike<{ data: any; error: any }>) => {
    try {
      const { data, error } = await q;
      return error ? [] : data || [];
    } catch {
      return [];
    }
  };
  const by = (table: string, cols = "*", order = "created_at") => get(db.from(table).select(cols).eq("member_id", memberId).order(order, { ascending: false }).limit(300));
  const [messages, notes, estimates, jobs, invoices, payments, visits, agreements, touchups, tasks, files, statuses, leads] = await Promise.all([
    by("messages", "id,body,channel,direction,sender_type,message_type,provider_status,created_at"),
    by("customer_notes", "id,body,pinned,created_by_name,created_at"),
    by("estimates", "id,number,title,created_at,sent_at,viewed_at,approved_at,declined_at,decline_reason,signer_name,chosen_total"),
    by("jobs", "id,title,status,scheduled_start,completed_at,technician_name,total,created_at,updated_at"),
    by("invoices", "id,number,total,sent_at,viewed_at,paid_at,paid_method,voided_at,created_at"),
    by("payments", "*"),
    by("visits", "id,title,status,scheduled_start,technician_name,technician_note,created_at", "scheduled_start"),
    by("service_agreements", "id,title,sent_at,accepted_at,accepted_by_name,created_at"),
    by("touchup_requests", "id,issue_type,description,created_at"),
    by("crm_tasks", "id,title,assigned_name,created_by_name,done_at,done_by_name,created_at"),
    by("customer_files", "id,name,created_by_name,created_at"),
    by("member_status_history", "id,old_status,new_status,changed_at", "changed_at"),
    by("leads", "id,lead_source,services,message,created_at"),
  ]);
  return { messages, notes, estimates, jobs, invoices, payments, visits, agreements, touchups, tasks, files, statuses, leads };
}

export function ActivityTimeline({ organizationId, memberId, navigate, title = "Activity" }: { organizationId: string; memberId: string; navigate?: (section: string) => void; title?: string }) {
  const [events, setEvents] = useState<ActivityEvent[] | null>(null),
    [filter, setFilter] = useState("all"),
    [shown, setShown] = useState(PAGE);
  useEffect(() => {
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- show Loading while a new customer loads
    setEvents(null);
    void loadSources(memberId).then((src) => live && setEvents(buildActivity(src, memberId)));
    return () => {
      live = false;
    };
  }, [memberId, organizationId]);
  const list = useMemo(() => {
    const kinds = ACTIVITY_FILTERS.find(([k]) => k === filter)?.[2] || [];
    return (events || []).filter((e) => !kinds.length || kinds.includes(e.kind));
  }, [events, filter]);
  // The day heading goes on the first event of each day.
  const heads = useMemo(() => list.map((e, i) => (i === 0 || dayHeading(e.at) !== dayHeading(list[i - 1].at) ? dayHeading(e.at) : "")), [list]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const [k, , ks] of ACTIVITY_FILTERS) c[k] = ks.length ? (events || []).filter((e) => ks.includes(e.kind)).length : (events || []).length;
    return c;
  }, [events]);
  return (
    <Card title={title} meta={events ? `${events.length} event${events.length === 1 ? "" : "s"}` : undefined} className="at-card">
      <div className="ds-seg at-filters" role="group" aria-label="Show">
        {ACTIVITY_FILTERS.filter(([k]) => k === "all" || counts[k]).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={filter === k}
            onClick={() => {
              setFilter(k);
              setShown(PAGE);
            }}
          >
            {label}
            {k !== "all" && <span className="at-count">{counts[k]}</span>}
          </button>
        ))}
      </div>
      {events === null ? (
        <p className="ds-note">Loading activity…</p>
      ) : !list.length ? (
        <p className="ds-note">Nothing here yet.</p>
      ) : (
        <ol className="at-list">
          {list.slice(0, shown).map((e, i) => {
            const head = heads[i];
            const time = new Date(e.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
            const body = (
              <>
                <span className={`at-dot${e.tone ? ` is-${e.tone}` : ""}`} aria-hidden="true">
                  <Icon name={e.icon} size={15} />
                </span>
                <span className="at-text">
                  <b>{e.title}</b>
                  {e.detail && <small>{e.detail}</small>}
                </span>
                <time dateTime={e.at}>{time}</time>
              </>
            );
            return (
              <li key={e.id}>
                {head && <h4 className="at-day">{head}</h4>}
                {e.open && navigate ? (
                  <button type="button" className="at-item is-link" onClick={() => openRecord(navigate, e.open!)}>
                    {body}
                  </button>
                ) : (
                  <div className="at-item">{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {list.length > shown && (
        <button type="button" className="ds-btn ds-btn-sm at-more" onClick={() => setShown((n) => n + PAGE * 2)}>
          Show older ({list.length - shown} more)
        </button>
      )}
    </Card>
  );
}
