"use client";
// "Don't notify the customer" checkbox, off by default. Shown wherever staff
// change a visit, touch-up or job date, so a batch of moves (or a change the
// customer already knows about) can be saved without a text and email.
import "./reschedule.css";

export const QUIET_DELIVERY = "Customer was not texted or emailed (Don't notify was checked).";

export function DontNotify({ checked, onChange, who = "the customer", hint }: { checked: boolean; onChange: (quiet: boolean) => void; who?: string; hint?: string }) {
  return (
    <label className="rs-notify">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        Don&apos;t notify {who}
        <small>{hint || `Saves the change without texting or emailing ${who === "the customer" ? "them" : who}.`}</small>
      </span>
    </label>
  );
}
