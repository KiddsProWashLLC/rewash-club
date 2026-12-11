"use client";
// Quick-create (+): start anything from any screen in two taps. On phones a
// round + sits beside the floating tab bar; on the iPhone Duo it sits under
// the side menu pill; on a computer the top bar's "New" button opens the same
// list. Each choice opens that screen with its blank form already showing
// (via openRecord's `create` flag), so nobody has to find the right page first.
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase as db } from "./supabase";
import { openRecord } from "./admin-links";
import { quickItemsFor, type BusinessFeatures, type QuickItem } from "./business-features";
import { Icon } from "./theme/icons";

type Props = {
  open: boolean;
  setOpen: (open: boolean) => void;
  features: BusinessFeatures;
  organizationId: string;
  /** Switch admin screen (the admin page's go()). */
  navigate: (section: string) => void;
  section: string;
};

export default function QuickCreate({ open, setOpen, features, organizationId, navigate, section }: Props) {
  const items = useMemo(() => quickItemsFor(features), [features]);
  const [picking, setPicking] = useState<QuickItem | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Escape closes; the page behind doesn't scroll while the list is open.
  useEffect(() => {
    if (!open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPicking(null);
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.documentElement.classList.add("rw-quick-open");
    const first = listRef.current?.querySelector<HTMLElement>("button, input");
    first?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      document.documentElement.classList.remove("rw-quick-open");
    };
  }, [open, setOpen]);

  const start = (item: QuickItem, memberId?: string) => {
    setOpen(false);
    // Already on that screen: don't push it again, just tell it to open the form.
    openRecord((target) => target !== section && navigate(target), {
      section: item.section,
      tab: item.tab,
      memberId: memberId || null,
      create: true,
    });
  };

  if (!items.length) return null;
  return (
    <>
      <button
        type="button"
        className={`rw-quick-fab${open ? " is-open" : ""}`}
        aria-label={open ? "Close new menu" : "Create new"}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen(!open)}
      >
        <Icon name="plus" size={26} />
      </button>
      {open && (
        <div className="rw-quick-layer">
          <button type="button" className="rw-quick-backdrop" aria-label="Close" onClick={() => setOpen(false)} />
          <div className="rw-quick-list" ref={listRef} role={picking ? "dialog" : "menu"} aria-label={picking ? `New ${picking.label.toLowerCase()}: pick a member` : "Create new"}>
            {picking ? (
              <MemberPicker
                organizationId={organizationId}
                title={`New ${picking.label.toLowerCase()} for…`}
                onBack={() => setPicking(null)}
                onPick={(id) => start(picking, id)}
              />
            ) : (
              <>
                <p className="rw-quick-title">Create new</p>
                {items.map((item, index) => (
                  <button
                    key={item.key}
                    type="button"
                    role="menuitem"
                    className="rw-quick-pill"
                    style={{ animationDelay: `${(items.length - 1 - index) * 22}ms` }}
                    onClick={() => (item.pickMember ? setPicking(item) : start(item))}
                  >
                    <span className="rw-quick-icon"><Icon name={item.icon} size={20} /></span>
                    <span>{item.label}</span>
                  </button>
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

type MemberRow = { id: string; first_name: string | null; last_name: string | null; properties?: { address_line1: string | null }[] };

function MemberPicker({
  organizationId,
  title,
  onBack,
  onPick,
}: {
  organizationId: string;
  title: string;
  onBack: () => void;
  onPick: (id: string) => void;
}) {
  const [rows, setRows] = useState<MemberRow[] | null>(null),
    [error, setError] = useState(""),
    [search, setSearch] = useState("");
  useEffect(() => {
    let live = true;
    void db
      .from("members")
      .select("id,first_name,last_name,customer_type,properties(address_line1)")
      .eq("organization_id", organizationId)
      .order("first_name", { ascending: true })
      .then(({ data, error: failed }) => {
        if (!live) return;
        if (failed) setError(failed.message);
        // Touch-ups are for plan members, not one-time customers.
        setRows(((data || []) as (MemberRow & { customer_type?: string })[]).filter((m) => m.customer_type !== "one_time"));
      });
    return () => {
      live = false;
    };
  }, [organizationId]);
  const q = search.trim().toLowerCase();
  const shown = (rows || [])
    .filter((m) => !q || `${m.first_name || ""} ${m.last_name || ""} ${m.properties?.[0]?.address_line1 || ""}`.toLowerCase().includes(q))
    .slice(0, 8);
  return (
    <div className="rw-quick-picker">
      <div className="rw-quick-picker-head">
        <button type="button" className="rw-quick-picker-back" onClick={onBack} aria-label="Back to the new menu">
          <Icon name="back" size={20} />
        </button>
        <b>{title}</b>
      </div>
      <input
        type="search"
        placeholder="Search name or address"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        aria-label="Search members"
        autoComplete="off"
      />
      <div className="rw-quick-picker-list">
        {rows === null ? (
          <p className="rw-quick-empty">Loading members…</p>
        ) : error ? (
          <p className="rw-quick-empty">Members could not be loaded: {error}</p>
        ) : shown.length ? (
          shown.map((m) => (
            <button key={m.id} type="button" onClick={() => onPick(m.id)}>
              <b>{[m.first_name, m.last_name].filter(Boolean).join(" ") || "No name"}</b>
              {m.properties?.[0]?.address_line1 ? <small>{m.properties[0].address_line1}</small> : null}
            </button>
          ))
        ) : (
          <p className="rw-quick-empty">{q ? "No member matches that." : "No members yet."}</p>
        )}
      </div>
    </div>
  );
}
