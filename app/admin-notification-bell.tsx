"use client";
import "./admin-notifications.css";
import { useEffect, useRef, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { alertTarget, openRecord } from "./admin-links";
import SwipeRow from "./swipe-row";

type Row = {
  id: string;
  title: string;
  body: string | null;
  section: string | null;
  member_id: string | null;
  event_type: string | null;
  created_at: string;
};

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
    const { error } = await db
      .from("admin_notification_reads")
      .upsert(
        ids.map((id) => ({ notification_id: id, auth_user_id: userId })),
        { onConflict: "notification_id,auth_user_id", ignoreDuplicates: true },
      );
    if (error) void load();
  };
  const markUnread = async (id: string) => {
    setRead((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    const { error } = await db
      .from("admin_notification_reads")
      .delete()
      .eq("notification_id", id)
      .eq("auth_user_id", userId);
    if (error) void load();
  };
  const toggle = (id: string) => (read.has(id) ? markUnread(id) : markRead([id]));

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
        <>
          <button className="admin-bell-scrim" aria-label="Close notifications" onClick={() => setOpen(false)} />
          <div className="admin-bell-panel" role="dialog" aria-label="Notifications">
            <header>
              <div>
                <b>Notifications</b>
                <small>{unread.length ? `${unread.length} unread` : "All caught up"}</small>
              </div>
              <span>
                <button
                  className="admin-bell-all"
                  disabled={!unread.length}
                  onClick={() => void markRead(unread.map((r) => r.id))}
                >
                  <Icon name="check" size={14} /> Mark all read
                </button>
                <button
                  className="admin-bell-settings"
                  aria-label="Notification settings"
                  onClick={() => {
                    setOpen(false);
                    navigate("Notifications");
                  }}
                >
                  <Icon name="settings" size={16} />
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
                {rows.map((r) => {
                  const isRead = read.has(r.id);
                  return (
                    <SwipeRow
                      key={r.id}
                      className={isRead ? "" : "unread"}
                      label={isRead ? "Mark unread" : "Mark read"}
                      onSwipe={() => void toggle(r.id)}
                    >
                      <button
                        className="admin-bell-open"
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
                      <button
                        className="rw-read-toggle"
                        aria-label={isRead ? `Mark unread: ${r.title}` : `Mark read: ${r.title}`}
                        title={isRead ? "Mark unread" : "Mark read"}
                        onClick={() => void toggle(r.id)}
                      >
                        {isRead ? <i className="rw-read-dot" /> : <Icon name="check" size={16} />}
                      </button>
                    </SwipeRow>
                  );
                })}
              </ul>
            )}
            {rows.length > 0 && <p className="admin-bell-hint">Tap the check to mark one read, or swipe it sideways.</p>}
          </div>
        </>
      )}
    </div>
  );
}
