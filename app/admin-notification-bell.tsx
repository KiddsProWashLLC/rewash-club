"use client";
import "./admin-notifications.css";
import { useEffect, useRef, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { openRecord } from "./admin-links";

type Row = {
  id: string;
  title: string;
  body: string | null;
  section: string | null;
  member_id: string | null;
  event_type: string | null;
  created_at: string;
};

// Where an alert about one member should land: that member's record, not
// just the section the alert belongs to.
function alertTarget(r: Row) {
  const memberId = r.member_id;
  if (r.section === "Operations")
    return { section: "Operations", memberId, tab: r.event_type === "member_message" ? "Messages" : "Touch-Ups" };
  if (r.section === "Schedule") return { section: "Members", memberId, tab: "Visits" };
  if (r.section === "Agreements" || r.section === "Inbox") return { section: r.section, memberId };
  return { section: "Members", memberId, tab: r.event_type === "referral_submitted" ? "Rewards" : "Overview" };
}

const ago = (value: string) => {
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

export default function AdminNotificationBell({
  organizationId,
  userId,
  navigate,
}: {
  organizationId: string;
  userId: string;
  navigate: (section: string) => void;
}) {
  const [rows, setRows] = useState<Row[]>([]),
    [read, setRead] = useState<Set<string>>(new Set()),
    [open, setOpen] = useState(false),
    box = useRef<HTMLDivElement>(null);

  const load = async () => {
    const { data } = await db
      .from("admin_notifications")
      .select("id,title,body,section,member_id,event_type,created_at")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .limit(30);
    const list = (data || []) as Row[];
    setRows(list);
    if (!list.length) return setRead(new Set());
    const { data: reads } = await db
      .from("admin_notification_reads")
      .select("notification_id")
      .eq("auth_user_id", userId)
      .in("notification_id", list.map((r) => r.id));
    setRead(new Set((reads || []).map((r: any) => r.notification_id)));
  };

  useEffect(() => {
    if (!organizationId) return;
    void load();
    const channel = db
      .channel(`admin-notifications-${organizationId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "admin_notifications",
          filter: `organization_id=eq.${organizationId}`,
        },
        () => void load(),
      )
      .subscribe();
    const timer = setInterval(() => void load(), 120000);
    return () => {
      clearInterval(timer);
      void db.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId, userId]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const unread = rows.filter((r) => !read.has(r.id));
  const markRead = async (ids: string[]) => {
    if (!ids.length) return;
    setRead((current) => new Set([...current, ...ids]));
    await db
      .from("admin_notification_reads")
      .upsert(
        ids.map((id) => ({ notification_id: id, auth_user_id: userId })),
        { onConflict: "notification_id,auth_user_id", ignoreDuplicates: true },
      );
  };

  return (
    <div className="admin-bell" ref={box}>
      <button
        className="ds-btn admin-bell-button"
        aria-label={`Notifications${unread.length ? `, ${unread.length} unread` : ""}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="bell" size={18} />
        {unread.length > 0 && (
          <span className="admin-bell-count">
            {unread.length > 9 ? "9+" : unread.length}
          </span>
        )}
      </button>
      {open && (
        <div className="admin-bell-panel" role="dialog" aria-label="Notifications">
          <header>
            <b>Notifications</b>
            <span>
              {unread.length > 0 && (
                <button onClick={() => void markRead(unread.map((r) => r.id))}>
                  Mark all read
                </button>
              )}
              <button
                onClick={() => {
                  setOpen(false);
                  navigate("Notifications");
                }}
              >
                Settings
              </button>
            </span>
          </header>
          {rows.length === 0 ? (
            <p className="admin-bell-empty">
              Nothing yet. New agreements, messages, touch-ups and more will
              show up here.
            </p>
          ) : (
            <ul>
              {rows.map((r) => (
                <li key={r.id} className={read.has(r.id) ? "" : "unread"}>
                  <button
                    onClick={() => {
                      void markRead([r.id]);
                      setOpen(false);
                      if (r.member_id) openRecord(navigate, alertTarget(r));
                      else if (r.section) navigate(r.section);
                    }}
                  >
                    <b>{r.title}</b>
                    {r.body && <span>{r.body}</span>}
                    <small>{ago(r.created_at)}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
