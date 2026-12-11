"use client";
// Street address box with suggestions as you type (Google Places, through the
// address-lookup edge function). Picking one fills street, city, state and ZIP.
// If lookups aren't set up yet, it's a plain text box.
import "./address-input.css";
import { useEffect, useId, useRef, useState, type InputHTMLAttributes } from "react";
import { supabase } from "./supabase";
import type { Address, Suggestion } from "../supabase/functions/_shared/address.mjs";

export type { Address };

// Once the lookup says it's off (no key) or Google refuses the key, stop
// asking this visit. `setupNote` says why, so the form can show it.
let lookupsOff = false;
let setupNote = "";

const newSession = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()).slice(2);

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: string;
  onChange: (text: string) => void;
  onPick: (address: Address) => void;
};

export default function AddressInput({ value, onChange, onPick, className, ...rest }: Props) {
  const listId = useId();
  const [items, setItems] = useState<Suggestion[]>([]),
    [open, setOpen] = useState(false),
    wrap = useRef<HTMLSpanElement>(null),
    [active, setActive] = useState(-1),
    [note, setNote] = useState("");
  const session = useRef(""),
    typed = useRef(false),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null),
    latest = useRef(0);

  useEffect(() => {
    if (!typed.current || lookupsOff) return;
    if (timer.current) clearTimeout(timer.current);
    const text = value.trim();
    if (text.length < 4) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setItems([]);
      return;
    }
    timer.current = setTimeout(async () => {
      if (!session.current) session.current = newSession();
      const ask = ++latest.current;
      const { data, error } = await supabase.functions.invoke("address-lookup", {
        body: { input: text, session: session.current },
      });
      if (ask !== latest.current) return;
      if (data?.disabled || (error && /not found|404/i.test(String(error.message)))) {
        lookupsOff = true;
        return setItems([]);
      }
      if (error) {
        // Google refused the key (not turned on, wrong restriction...): say so
        // once instead of failing silently, then stop asking.
        const details = await (error as { context?: Response }).context?.json?.().catch(() => null);
        if (details?.setup) {
          lookupsOff = true;
          setupNote = details.setup;
          setNote(setupNote);
        }
        return setItems([]);
      }
      const list: Suggestion[] = data?.suggestions || [];
      setItems(list);
      setActive(-1);
      setOpen(list.length > 0);
      // On phones the list can open under the sticky Save bar or the
      // keyboard, so bring the field up near the top of the screen.
      if (list.length && window.matchMedia("(max-width: 900px)").matches) {
        wrap.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      }
    }, 250);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [value]);

  const pick = async (s: Suggestion) => {
    setOpen(false);
    setItems([]);
    typed.current = false;
    onChange(s.main);
    const { data } = await supabase.functions.invoke("address-lookup", {
      body: { action: "details", id: s.id, session: session.current },
    });
    session.current = ""; // a pick ends the lookup session
    const a: Address | undefined = data?.address;
    if (a) onPick({ ...a, line1: a.line1 || s.main });
  };

  return (
    <span className={open ? "addr-input is-open" : "addr-input"} ref={wrap}>
      <input
        {...rest}
        className={className}
        value={value}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          typed.current = true;
          if (setupNote && !note) setNote(setupNote);
          onChange(e.target.value);
        }}
        onFocus={() => items.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!open || !items.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => (i + 1) % items.length);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => (i <= 0 ? items.length - 1 : i - 1));
          } else if (e.key === "Enter" && active >= 0) {
            e.preventDefault();
            void pick(items[active]);
          } else if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && items.length > 0 && (
        <span className="addr-list" role="listbox" id={listId}>
          {items.map((s, i) => (
            <span
              key={s.id}
              id={`${listId}-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === active}
              className={`addr-option${i === active ? " is-active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                void pick(s);
              }}
            >
              <b>{s.main}</b>
              {s.secondary && <small>{s.secondary}</small>}
            </span>
          ))}
          <span className="addr-credit">Suggestions by Google</span>
        </span>
      )}
      {note && (
        <small className="addr-note" role="status">
          Address suggestions are off. {note} You can still type the address.
        </small>
      )}
    </span>
  );
}
