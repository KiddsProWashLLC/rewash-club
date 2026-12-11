"use client";
// Links between admin screens that must land on one record (a member, visit,
// touch-up or agreement), never on whichever record the screen showed last.
// The caller stores the target and switches section; the screen applies the
// target once its data has loaded, then forgets it.
import { useEffect, useRef, useState } from "react";

export type OpenTarget = {
  section: string;
  memberId?: string | null;
  visitId?: string | null;
  touchupId?: string | null;
  agreementId?: string | null;
  // Estimates, One-time jobs and Invoices: the row to open.
  recordId?: string | null;
  tab?: string;
  // Quick-create (+): open the screen's blank "new" form instead of a record.
  create?: boolean;
};

const KEY = "rewash:open-target",
  EVENT = "rewash:open-target",
  MAX_AGE_MS = 2 * 60 * 1000;

// Remembers where to land for the next admin screen that loads (openRecord,
// or the iPhone app opening the admin from a tapped notification).
export function storeOpenTarget(target: OpenTarget) {
  sessionStorage.setItem(KEY, JSON.stringify({ ...target, at: Date.now() }));
}

// The address part for an admin screen: "Price Book" -> "price-book".
export const sectionSlug = (name: string) =>
  name.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");

// Where an alert about one member should land: that member's record, not
// just the section the alert belongs to. Used by the bell and app pushes.
export function alertTarget(r: {
  section: string | null;
  member_id: string | null;
  event_type: string | null;
}): OpenTarget {
  const memberId = r.member_id;
  if (r.section === "Leads") return { section: "Leads" };
  // One-time work: open its own screen (filtered to that customer where the
  // screen supports it), not the plan member page.
  if (r.section && ["Estimates", "Invoices", "Jobs", "Customers", "Upcoming Payments"].includes(r.section)) return { section: r.section, memberId };
  if (r.event_type === "tech_reschedule_request" || r.event_type === "estimate_approved") return { section: "Schedule", memberId };
  if (r.section === "Operations")
    return { section: "Operations", memberId, tab: r.event_type === "member_message" ? "Messages" : "Touch-Ups" };
  if (r.section === "Schedule") return { section: "Members", memberId, tab: "Visits" };
  if (r.section === "Agreements" || r.section === "Inbox") return { section: r.section, memberId };
  return { section: "Members", memberId, tab: r.event_type === "referral_submitted" ? "Rewards" : "Overview" };
}

export function openRecord(navigate: (section: string) => void, target: OpenTarget) {
  storeOpenTarget(target);
  navigate(target.section);
  // A screen that is already showing doesn't remount, so tell it too.
  window.dispatchEvent(new CustomEvent(EVENT));
}

export function peekOpenTarget(section: string): OpenTarget | null {
  try {
    const target = JSON.parse(sessionStorage.getItem(KEY) || "null");
    if (target?.section === section && Date.now() - Number(target.at || 0) < MAX_AGE_MS) return target;
  } catch {
    /* a bad value is ignored */
  }
  return null;
}

// Runs apply(target) once, when the screen's data is ready.
export function useOpenTarget(section: string, ready: boolean, apply: (target: OpenTarget) => void) {
  const [tick, setTick] = useState(0),
    applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(() => {
    const listener = () => setTick((n) => n + 1);
    window.addEventListener(EVENT, listener);
    return () => window.removeEventListener(EVENT, listener);
  }, []);
  useEffect(() => {
    if (!ready) return;
    const target = peekOpenTarget(section);
    if (!target) return;
    sessionStorage.removeItem(KEY);
    applyRef.current(target);
  }, [ready, tick, section]);
}
