"use client";
// How often members use their portal. The member's portal checks in while it
// is on screen (care_member_portal_ping); admins read the totals per member
// (care_member_portal_usage) and the recent sessions of one member.
// SQL: supabase/migrations/20261226100000_member_portal_activity.sql
import { useEffect } from "react";
import { supabase as db } from "./supabase";
import { isNativeApp } from "./native-app";

const CHECK_IN_MS = 3 * 60 * 1000;

const ping = (memberId: string, page?: string) => {
  void db
    .rpc("care_member_portal_ping", {
      p_member_id: memberId,
      p_page: page || null,
      p_source: isNativeApp() ? "app" : "web",
    })
    .then(() => undefined, () => undefined);
};

/** Records portal use while the member's portal is on screen. */
export function usePortalCheckIn(memberId: string, page: string) {
  // Each page they open (also starts a session when they arrive).
  useEffect(() => {
    if (memberId) ping(memberId, page);
  }, [memberId, page]);
  // While the portal stays on screen, and when they come back to it.
  useEffect(() => {
    if (!memberId) return;
    const visible = () => document.visibilityState === "visible";
    const timer = setInterval(() => {
      if (visible()) ping(memberId);
    }, CHECK_IN_MS);
    const onShow = () => {
      if (visible()) ping(memberId);
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [memberId]);
}

export type PortalUsage = {
  member_id: string;
  login_ready: boolean;
  last_sign_in_at: string | null;
  first_open_at: string | null;
  last_open_at: string | null;
  opens_30d: number;
  opens_90d: number;
  opens_total: number;
  minutes_30d: number;
  app_opens_30d: number;
};

export type PortalSession = {
  id: string;
  started_at: string;
  last_seen_at: string;
  page_views: number;
  pages: string[];
  source: "web" | "app";
};

/** Usage for every member of a company, by member id. null = not set up yet (SQL not run). */
export async function loadPortalUsage(organizationId: string) {
  const { data, error } = await db.rpc("care_member_portal_usage", {
    p_organization_id: organizationId,
  });
  if (error) return null;
  return new Map<string, PortalUsage>(
    ((data || []) as PortalUsage[]).map((row) => [row.member_id, row]),
  );
}

export async function loadPortalSessions(memberId: string, limit = 8) {
  const { data, error } = await db
    .from("member_portal_sessions")
    .select("id,started_at,last_seen_at,page_views,pages,source")
    .eq("member_id", memberId)
    .order("started_at", { ascending: false })
    .limit(limit);
  return error ? null : ((data || []) as PortalSession[]);
}

/** Which bucket a member falls in for the Members filter. */
export type PortalBucket = "active" | "quiet" | "never" | "no-login";
export function portalBucket(u?: PortalUsage | null): PortalBucket {
  if (!u || (!u.login_ready && !u.last_open_at)) return "no-login";
  if (!u.last_open_at) return "never";
  return u.opens_30d > 0 ? "active" : "quiet";
}

const DAY = 86400000;
export function agoText(iso?: string | null, now = Date.now()) {
  if (!iso) return "Never";
  const then = new Date(iso).getTime(),
    mins = Math.max(0, Math.round((now - then) / 60000));
  if (mins < 2) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor((now - then) / DAY);
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: days > 300 ? "numeric" : undefined });
}

/** One short line for the member list. */
export function portalLine(u?: PortalUsage | null) {
  const bucket = portalBucket(u);
  if (bucket === "no-login") return { text: "No login yet", tone: "idle" as const };
  if (bucket === "never") return { text: "Never opened", tone: "warn" as const };
  return {
    text: `${agoText(u!.last_open_at)}${u!.opens_30d ? ` · ${u!.opens_30d} in 30 days` : ""}`,
    tone: bucket === "active" ? ("ok" as const) : ("idle" as const),
  };
}

export const sessionMinutes = (s: PortalSession) =>
  Math.max(1, Math.round((new Date(s.last_seen_at).getTime() - new Date(s.started_at).getTime()) / 60000));
