"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * Keeps an unsaved form in localStorage so work survives a page reload, a phone
 * dropping the tab in the background, or leaving the screen and coming back.
 *
 * A draft is only written while the form differs from what was last saved, and
 * it is removed when the form is saved or closed on purpose.
 */

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PREFIX = "rewash:draft:";

export type FormDraft<T = unknown> = {
  v: 1;
  savedAt: number;
  /** The record the editor was opened with (so the same editor can reopen). */
  initial: Record<string, unknown>;
  /** The form as the person left it. */
  value: T;
  /** The form as it was when last saved, to tell if anything changed. */
  clean: string;
};

export const draftKey = (kind: string, scope: string | undefined | null) =>
  `${PREFIX}${kind}:${scope || "default"}`;

export function readDraft<T = unknown>(key: string | null): FormDraft<T> | null {
  if (!key || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const draft = JSON.parse(raw) as FormDraft<T>;
    if (draft?.v !== 1 || Date.now() - Number(draft.savedAt) > MAX_AGE_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

export function clearDraft(key: string | null) {
  if (!key || typeof window === "undefined") return;
  try {
    localStorage.removeItem(key);
  } catch {
    /* storage can be unavailable in private modes */
  }
}

function writeDraft(key: string, draft: FormDraft) {
  try {
    localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    /* full or unavailable storage: the form still works, it just isn't kept */
  }
}

/** The record an editor was opened with, without the draft riding along on it. */
export function withoutDraft<T extends Record<string, unknown>>(initial: T): T {
  if (!initial || !("__draft" in initial)) return initial;
  const rest = { ...initial };
  delete rest.__draft;
  return rest;
}

/** Opens an editor on a saved draft: the editor reads `initial.__draft`. */
export function resumeFrom(draft: FormDraft) {
  return { ...(draft.initial || {}), __draft: draft };
}

/**
 * Saves `value` as a draft while it differs from the last saved version.
 * `initial` is the record the editor was opened with; when it carries a
 * `__draft` (see resumeFrom), the clean baseline comes from that draft.
 */
export function useFormDraft<T>(
  key: string | null,
  value: T,
  initial: { __draft?: FormDraft } & Record<string, unknown>,
) {
  const [clean, setClean] = useState<string>(
    () => initial?.__draft?.clean ?? JSON.stringify(value),
  );
  const json = JSON.stringify(value);
  const dirty = json !== clean;
  // What the listeners below write, kept current after every render.
  const latest = useRef({ json, clean, value, initial: withoutDraft(initial || {}) });
  useLayoutEffect(() => {
    latest.current = { json, clean, value, initial: withoutDraft(initial || {}) };
  });

  const flush = () => {
    if (!key) return;
    const now = latest.current;
    if (now.json === now.clean) return clearDraft(key);
    writeDraft(key, {
      v: 1,
      savedAt: Date.now(),
      initial: now.initial,
      value: now.value,
      clean: now.clean,
    });
  };

  useEffect(() => {
    if (!key) return;
    const timer = window.setTimeout(flush, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, json]);

  // Phones can freeze or drop a hidden tab without warning: write right away.
  useEffect(() => {
    if (!key) return;
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      // Leaving the screen with unsaved changes keeps the draft.
      flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return {
    dirty,
    /** Call after a successful save, with the form as saved. */
    markSaved(saved: T) {
      const next = JSON.stringify(saved);
      latest.current = { ...latest.current, clean: next };
      setClean(next);
      clearDraft(key);
    },
    /** Call when the person closes the form on purpose. */
    discard() {
      latest.current = { ...latest.current, clean: latest.current.json };
      clearDraft(key);
    },
  };
}
