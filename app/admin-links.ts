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
};

const KEY = "rewash:open-target",
  EVENT = "rewash:open-target",
  MAX_AGE_MS = 2 * 60 * 1000;

export function openRecord(navigate: (section: string) => void, target: OpenTarget) {
  sessionStorage.setItem(KEY, JSON.stringify({ ...target, at: Date.now() }));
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
