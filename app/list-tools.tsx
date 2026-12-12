"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- list rows are untyped Supabase rows */
// Everyday list tools shared by Members, Customers, Leads, Estimates, Jobs and
// Invoices: click a column to sort, tick rows to act on many at once, export
// what you see to a spreadsheet, save the current search + filters as a view,
// and show or hide archived records.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./theme/icons";
import "./theme/list-tools.css";

// ------------------------------------------------------------------ sorting

import { sortRows, toCsvText, type CsvColumn, type SortState, type SortValue } from "./list-math";
export { sortRows, toCsvText, type CsvColumn, type SortState, type SortValue };

/** A table header you can click to sort: first click A to Z (or low to high), then Z to A, then back to the list's own order. */
export function SortTh({
  k,
  sort,
  setSort,
  children,
  className,
  firstDir = "asc",
  lead,
}: {
  k: string;
  sort: SortState;
  setSort: (s: SortState) => void;
  children: ReactNode;
  className?: string;
  firstDir?: "asc" | "desc";
  lead?: ReactNode;
}) {
  const on = sort?.key === k;
  const next = (): SortState => {
    if (!on) return { key: k, dir: firstDir };
    if (sort!.dir === firstDir) return { key: k, dir: firstDir === "asc" ? "desc" : "asc" };
    return null;
  };
  return (
    <th className={`${className || ""} lt-sort-th`.trim()} aria-sort={on ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"}>
      {lead}
      {/* The arrow is drawn in CSS so the header's text stays just its name (phone cards copy it as a label). */}
      <button type="button" className={`lt-sort${on ? ` is-on is-${sort!.dir}` : ""}`} onClick={() => setSort(next())}>
        {children}
      </button>
    </th>
  );
}

/** Phones hide table headers, so they sort from this dropdown instead. */
export function SortSelect({ sort, setSort, options, defaultLabel = "newest first" }: { sort: SortState; setSort: (s: SortState) => void; defaultLabel?: string; options: [key: string, label: string, dir: "asc" | "desc"][] }) {
  const value = sort ? `${sort.key}:${sort.dir}` : "";
  return (
    <select className="lt-sort-select" aria-label="Sort by" value={value} onChange={(e) => {
      const [key, dir] = e.target.value.split(":");
      setSort(key ? { key, dir: dir as "asc" | "desc" } : null);
    }}>
      <option value="">Sort: {defaultLabel}</option>
      {options.map(([key, label, dir]) => (
        <option key={`${key}:${dir}`} value={`${key}:${dir}`}>
          Sort: {label}
        </option>
      ))}
    </select>
  );
}

// ---------------------------------------------------------------- selecting

/** Ticked rows. Rows that leave the list (filtered out, archived) drop out of the selection. */
export function useSelection(visibleIds: string[]) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const key = visibleIds.join("|");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- drop ticks for rows that left the list
    setPicked((cur) => {
      if (!cur.size) return cur;
      const keep = new Set(visibleIds.filter((id) => cur.has(id)));
      return keep.size === cur.size ? cur : keep;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key stands for visibleIds
  }, [key]);
  const toggle = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const all = visibleIds.length > 0 && visibleIds.every((id) => picked.has(id));
  const toggleAll = () => setPicked(all ? new Set() : new Set(visibleIds));
  return { picked, count: picked.size, toggle, toggleAll, all, some: picked.size > 0 && !all, clear: () => setPicked(new Set()), has: (id: string) => picked.has(id) };
}
export type Selection = ReturnType<typeof useSelection>;

/** The "select all" box. It sits inside the first header cell, so phone card layouts keep working. */
export function AllCheck({ sel, label = "Select all shown" }: { sel: Selection; label?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = sel.some;
  }, [sel.some]);
  return (
    <span className="lt-check">
      <input ref={ref} type="checkbox" aria-label={label} checked={sel.all} onChange={sel.toggleAll} />
    </span>
  );
}

/** A row's tick box, placed inside the row's first cell. Ticking never opens the record. */
export function RowCheck({ sel, id, label }: { sel: Selection; id: string; label: string }) {
  return (
    <span className="lt-check">
      <input type="checkbox" aria-label={`Select ${label}`} checked={sel.has(id)} onClick={(e) => e.stopPropagation()} onChange={() => sel.toggle(id)} />
    </span>
  );
}

/** The bar that appears while rows are ticked. Children are the action buttons. */
export function BulkBar({ sel, noun, children }: { sel: Selection; noun: [string, string]; children: ReactNode }) {
  if (!sel.count) return null;
  return (
    <div className="lt-bulk" role="region" aria-label="Actions for selected rows">
      <strong>
        {sel.count} {sel.count === 1 ? noun[0] : noun[1]} selected
      </strong>
      <div className="lt-bulk-actions">{children}</div>
      <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm" onClick={sel.clear}>
        Clear
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- exporting

/** Downloads rows as a .csv file that opens in Excel, Numbers or Google Sheets. */
export function downloadCsv<T>(name: string, columns: CsvColumn<T>[], rows: T[]) {
  const day = new Date().toLocaleDateString("en-CA");
  // The BOM makes Excel read accents and symbols correctly.
  const blob = new Blob(["﻿" + toCsvText(columns, rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${day}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportButton({ onClick, label = "Export" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="ds-btn ds-btn-sm lt-export" onClick={onClick} title="Download what's shown as a spreadsheet (CSV)">
      <Icon name="download" size={15} /> {label}
    </button>
  );
}

// ---------------------------------------------------------------- saved views

export type ViewState = Record<string, unknown>;
type SavedView = { name: string; state: ViewState };

const viewsKey = (list: string, org: string) => `rewash:views:${org}:${list}`;
function readViews(list: string, org: string): SavedView[] {
  try {
    const v = JSON.parse(localStorage.getItem(viewsKey(list, org)) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * Saved views: a name for the current search, filters and sort. Kept on this
 * device (browser storage), one list per company and screen.
 */
export function SavedViews({ list, organizationId, current, onApply }: { list: string; organizationId: string; current: ViewState; onApply: (s: ViewState) => void }) {
  const [views, setViews] = useState<SavedView[]>([]),
    [open, setOpen] = useState(false),
    [naming, setNaming] = useState(false),
    [name, setName] = useState(""),
    box = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from browser storage
  useEffect(() => setViews(readViews(list, organizationId)), [list, organizationId]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && (setOpen(false), setNaming(false));
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (setOpen(false), setNaming(false));
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const store = (next: SavedView[]) => {
    setViews(next);
    try {
      localStorage.setItem(viewsKey(list, organizationId), JSON.stringify(next));
    } catch {
      /* private mode: the view lasts until reload */
    }
  };
  const same = (a: ViewState, b: ViewState) => JSON.stringify(a) === JSON.stringify(b);
  const activeView = views.find((v) => same(v.state, current));
  const save = () => {
    const n = name.trim();
    if (!n) return;
    store([...views.filter((v) => v.name.toLowerCase() !== n.toLowerCase()), { name: n, state: current }]);
    setName("");
    setNaming(false);
    setOpen(false);
  };
  return (
    <div className="lt-views" ref={box}>
      <button type="button" className={`ds-btn ds-btn-sm${activeView ? " is-on" : ""}`} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>
        <Icon name="star" size={15} /> {activeView ? activeView.name : "Views"}
      </button>
      {open && (
        <div className="lt-views-menu" role="menu">
          {views.length ? (
            views.map((v) => (
              <div className="lt-view-row" key={v.name}>
                <button
                  type="button"
                  role="menuitem"
                  className={same(v.state, current) ? "is-on" : undefined}
                  onClick={() => {
                    onApply(v.state);
                    setOpen(false);
                  }}
                >
                  {v.name}
                </button>
                <button type="button" className="lt-view-x" aria-label={`Delete view ${v.name}`} onClick={() => store(views.filter((x) => x !== v))}>
                  <Icon name="close" size={13} />
                </button>
              </div>
            ))
          ) : (
            <p className="lt-views-empty">Set up a search and filters, then save them here to come back in one tap.</p>
          )}
          {naming ? (
            <form
              className="lt-view-new"
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              <input autoFocus /* eslint-disable-line jsx-a11y/no-autofocus -- the user just asked to name a view */ aria-label="View name" placeholder="Name this view" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
              <button className="ds-btn ds-btn-primary ds-btn-sm" disabled={!name.trim()}>
                Save
              </button>
            </form>
          ) : (
            <button type="button" role="menuitem" className="lt-view-add" onClick={() => setNaming(true)}>
              <Icon name="plus" size={14} /> Save current view
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- filters

/** A compact dropdown filter for a toolbar ("Any tag", "Any city"...). Hidden when there is nothing to pick. */
export function FilterSelect({ label, value, onChange, options, any }: { label: string; value: string; onChange: (v: string) => void; options: string[]; any: string }) {
  if (!options.length && !value) return null;
  return (
    <select className={`lt-filter${value ? " is-on" : ""}`} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{any}</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

/** Distinct, sorted, non-empty values. */
export const distinct = (values: unknown[]) =>
  [...new Set(values.map((v) => String(v ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en-US", { sensitivity: "base" }));

// ---------------------------------------------------------------- archive

export const isArchived = (row: any) => Boolean(row?.archived_at);

/** "Show archived" switch for a toolbar; shows how many are hidden. */
export function ArchivedToggle({ on, set, count }: { on: boolean; set: (v: boolean) => void; count: number }) {
  if (!count && !on) return null;
  return (
    <button type="button" className={`ds-btn ds-btn-sm lt-archived${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => set(!on)}>
      <Icon name="archive" size={15} /> {on ? "Showing archived" : `Archived (${count})`}
    </button>
  );
}

/** True when the database doesn't have the archive column yet (SQL not run). */
export const archiveMissing = (msg?: string) => /archived_at/i.test(msg || "") && /(column|schema cache)/i.test(msg || "");

export const ARCHIVE_SQL_HINT = "Archiving needs the database update. Run supabase/migrations/20270113100000_crm_basics.sql in Supabase, then try again.";

/** Remembers a list's view state for this tab, so leaving and coming back keeps your search, filters and sort. */
export function useListMemory<T extends ViewState>(key: string, initial: T): [T, (patch: Partial<T> | ((s: T) => Partial<T>)) => void] {
  const storageKey = `rewash:list:${key}`;
  const [state, setState] = useState<T>(() => {
    if (typeof window === "undefined") return initial;
    try {
      return { ...initial, ...(JSON.parse(sessionStorage.getItem(storageKey) || "null") || {}) };
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state, storageKey]);
  const patch = (p: Partial<T> | ((s: T) => Partial<T>)) => setState((s) => ({ ...s, ...(typeof p === "function" ? p(s) : p) }));
  return [state, patch];
}
