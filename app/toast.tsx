"use client";
// One toast system for the admin, the member portal and the technician app.
// Screens keep calling show("Saved.") with plain text: the tone (success,
// error, warning, info) is read from the words, so no call site has to change.
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./theme/icons";
import "./theme/toast.css";

export type ToastTone = "success" | "error" | "warning" | "info";
export type ToastAction = { label: string; run: () => void | Promise<void> };
export type ToastItem = { id: number; message: string; tone: ToastTone; ms: number; run: number; leaving?: boolean; action?: ToastAction };

const ACTION_EVENT = "rewash:toast-action";
/**
 * Shows a toast with a button, such as "Archived Sam Lee. [Undo]". Any screen
 * can call it; the page's toast stack picks it up. Stays up longer so there
 * is time to tap the button.
 */
export function toastWithAction(message: string, action: ToastAction, tone?: ToastTone) {
  window.dispatchEvent(new CustomEvent(ACTION_EVENT, { detail: { message, action, tone } }));
}

const ERROR = /\bcould ?n[o'’]?t\b|didn[o'’]?t work|\bfailed\b|\berror\b|\bnot (saved|deleted|stopped|added|sent|removed)\b|wasn[o'’]t saved|\bunknown\b|stopped partway|do not match|\bmissing\b|already (in use|referred)|no card was added/i;
const WARNING = /^(add|enter|pick|choose|give|describe|set|confirm|select|hang on|create this)\b|\bmust\b|\bhas to\b|\boverlap\b|needs a quote|didn[o'’]?t send|on this device only|can[o'’]?t be negative|texted stop|\bhas no\b|can[o'’]?t be deleted|\bover \d+ ?mb\b|looks empty|^there[’']?s no|^no .{0,20} covers|first \(|first\.$|\bbut\b.{0,40}\bneeds?\b/i;
const SUCCESS = /\b(saved|updated|sent|copied|added|removed|deleted|created|submitted|scheduled|recorded|uploaded|moved|marked|voided|cancelled|canceled|reopened|stopped|unlocked|ready|provisioned|checked|disconnected|kept|generated|alerted|opened|picked up|declined|done|archived|restored|merged|exported|completed)\b/i;

/** Reads a toast's tone from its words. Errors win over warnings, warnings over success. */
export function toastTone(message: string): ToastTone {
  if (ERROR.test(message)) return "error";
  if (WARNING.test(message)) return "warning";
  if (SUCCESS.test(message)) return "success";
  return "info";
}

// How long each tone stays up, in ms. Errors stay long enough to read.
const LIFETIME: Record<ToastTone, number> = { success: 3200, info: 4500, warning: 5500, error: 7000 };
const MAX = 3;
const ICON: Record<ToastTone, string> = { success: "check", error: "alert", warning: "alert", info: "bell" };
const TITLE: Record<ToastTone, string> = { success: "Done", error: "Something went wrong", warning: "Heads up", info: "Note" };

let nextId = 1;

export function useToasts() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<number, { handle: number; left: number; started: number }>());

  const remove = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) window.clearTimeout(t.handle);
    timers.current.delete(id);
    setItems((all) => all.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    window.setTimeout(() => setItems((all) => all.filter((x) => x.id !== id)), 180);
  }, []);

  const arm = useCallback(
    (id: number, ms: number) => {
      const old = timers.current.get(id);
      if (old) window.clearTimeout(old.handle);
      timers.current.set(id, { handle: window.setTimeout(() => remove(id), ms), left: ms, started: Date.now() });
    },
    [remove],
  );

  const push = useCallback(
    (message: string, tone?: ToastTone, ms?: number, action?: ToastAction) => {
      const text = String(message || "").trim();
      if (!text) return;
      const t = tone || toastTone(text);
      const life = ms || (action ? 9000 : LIFETIME[t]);
      setItems((all) => {
        const same = action ? undefined : all.find((x) => x.message === text && !x.leaving && !x.action);
        if (same) {
          arm(same.id, life);
          return all.map((x) => (x === same ? { ...x, ms: life, run: x.run + 1 } : x));
        }
        const id = nextId++;
        arm(id, life);
        const live = all.filter((x) => !x.leaving);
        const drop = live.length >= MAX ? live.slice(0, live.length - MAX + 1).map((x) => x.id) : [];
        drop.forEach((d) => {
          const tm = timers.current.get(d);
          if (tm) window.clearTimeout(tm.handle);
          timers.current.delete(d);
        });
        return [...all.filter((x) => !drop.includes(x.id)), { id, message: text, tone: t, ms: life, run: 0, action }];
      });
    },
    [arm],
  );

  const pause = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (!t) return;
    window.clearTimeout(t.handle);
    t.left = Math.max(800, t.left - (Date.now() - t.started));
  }, []);
  const resume = useCallback(
    (id: number) => {
      const t = timers.current.get(id);
      if (!t) return;
      t.started = Date.now();
      t.handle = window.setTimeout(() => remove(id), t.left);
    },
    [remove],
  );

  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((t) => window.clearTimeout(t.handle));
  }, []);

  useEffect(() => {
    const onAction = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      push(d.message, d.tone, undefined, d.action);
    };
    window.addEventListener(ACTION_EVENT, onAction);
    return () => window.removeEventListener(ACTION_EVENT, onAction);
  }, [push]);

  return { items, push, dismiss: remove, pause, resume };
}

/** The toast stack. Render it once per screen, after the page content. */
export function ToastStack({ toasts }: { toasts: ReturnType<typeof useToasts> }) {
  const { items, dismiss, pause, resume } = toasts;
  return (
    <section className="rw-toasts" aria-label="Notifications">
      {items.map((t) => (
        <div
          key={t.id}
          className={`rw-toast is-${t.tone}${t.leaving ? " is-leaving" : ""}`}
          role={t.tone === "error" ? "alert" : "status"}
          aria-live={t.tone === "error" ? "assertive" : "polite"}
          onMouseEnter={() => pause(t.id)}
          onMouseLeave={() => resume(t.id)}
          onFocus={() => pause(t.id)}
          onBlur={() => resume(t.id)}
        >
          <span className="rw-toast-icon" aria-hidden="true">
            <Icon name={ICON[t.tone]} size={16} />
          </span>
          <div className="rw-toast-body">
            <span className="rw-sr">{TITLE[t.tone]}: </span>
            {t.message}
          </div>
          {t.action && (
            <button
              type="button"
              className="rw-toast-action"
              onClick={() => {
                const act = t.action!;
                dismiss(t.id);
                void act.run();
              }}
            >
              {t.action.label}
            </button>
          )}
          <button type="button" className="rw-toast-close" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}>
            <Icon name="close" size={14} />
          </button>
          <i key={t.run} className="rw-toast-timer" style={{ animationDuration: `${t.ms}ms` }} aria-hidden="true" />
        </div>
      ))}
    </section>
  );
}
