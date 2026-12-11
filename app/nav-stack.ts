"use client";
// Pages that open on top of a screen: a member's page over the member list,
// a customer, estimate or agreement drawer, and so on. Each one gets its own
// history entry, so the phone's back swipe, the browser's back button and
// the top bar's "‹ Back" all close it first, before leaving the screen.
import { useEffect, useRef, useSyncExternalStore } from "react";

type Entry = { id: number; label: string; overlay: boolean; close: () => void; popped?: boolean };

let nextId = 1;
let skipPops = 0;
let stack: Entry[] = [];
// History entries of pages that closed while another entry was on top of
// them (so their entry couldn't be taken back). Landing on one is skipped,
// otherwise that back step would do nothing.
const dead = new Set<number>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

/**
 * Call from the admin page's popstate handler first. Returns true when the
 * back step closed a page on top (or was our own clean-up step), so the
 * screen itself should stay put.
 */
export function handleSubpagePop(): boolean {
  if (skipPops > 0) {
    skipPops -= 1;
    return true;
  }
  const top = stack.at(-1);
  if (!top) return false;
  top.popped = true;
  top.close();
  // Some pages ask before closing (unsaved changes) and may stay open: give
  // them their history entry back so the next back step closes them again.
  setTimeout(() => {
    if (stack.includes(top)) {
      top.popped = false;
      window.history.pushState({ ...(window.history.state || {}), rwSub: top.id }, "");
    }
  }, 0);
  return true;
}

// One listener for the whole app, ahead of any page's own: a back step that
// closes a page on top stops there, so the screen underneath stays put. The
// admin page, member portal and technician app all get this for free.
let installed = false;
function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener(
    "popstate",
    (event) => {
      if (handleSubpagePop()) event.stopImmediatePropagation();
      const landed = window.history.state?.rwSub;
      if (landed && dead.has(landed) && !stack.some((e) => e.id === landed)) {
        dead.delete(landed);
        skipPops += 1;
        setTimeout(() => window.history.back(), 0);
      }
    },
    true,
  );
}

/** The page on top that isn't a full-screen drawer, for the top bar's back button. */
export function useTopSubpage(): Entry | undefined {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => stack.filter((e) => !e.overlay).at(-1),
    () => undefined,
  );
}

/**
 * Registers a page on top of the current screen while it is shown.
 * label: where back goes, shown as "‹ label" in the top bar.
 * overlay: true for drawers and pop-ups, which show their own back button.
 */
export function useSubpage(label: string, close: () => void, { overlay = false, active = true } = {}) {
  const closeRef = useRef(close);
  const entryRef = useRef<Entry | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    closeRef.current = close;
    if (entryRef.current) entryRef.current.label = label;
  });
  useEffect(() => {
    if (!active || typeof window === "undefined") return;
    install();
    // React may unmount and mount again straight away (development): keep
    // the same history entry instead of stepping back and forward.
    if (pending.current) {
      clearTimeout(pending.current);
      pending.current = null;
    }
    let entry = entryRef.current;
    if (!entry) {
      entry = { id: nextId++, label, overlay, close: () => closeRef.current() };
      entryRef.current = entry;
      window.history.pushState({ ...(window.history.state || {}), rwSub: entry.id }, "");
    }
    const mine = entry;
    stack = [...stack.filter((e) => e !== mine), mine];
    notify();
    return () => {
      stack = stack.filter((e) => e !== mine);
      notify();
      pending.current = setTimeout(() => {
        pending.current = null;
        entryRef.current = null;
        // Closed with its own button: take its history entry back off too.
        if (!mine.popped && window.history.state?.rwSub === mine.id) {
          skipPops += 1;
          window.history.back();
        } else if (!mine.popped) dead.add(mine.id);
      }, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}
