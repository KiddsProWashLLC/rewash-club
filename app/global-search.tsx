"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Search everything from one box: members, customers, leads, estimates, jobs
// and invoices, by name, email, phone (any format), address or number. Opens
// from the top bar's search button, Ctrl+K / ⌘K, or "/" anywhere outside a
// text box. Before you type it lists what you opened recently.
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase as db } from "./supabase";
import { openRecord } from "./admin-links";
import { screenAvailable, type BusinessFeatures } from "./business-features";
import { Icon } from "./theme/icons";
import { KIND_ICON, KIND_LABEL, readRecent, recentTarget, rememberRecent, type RecentKind, type RecentRecord } from "./recent-records";
import "./theme/global-search.css";

type Hit = { kind: RecentKind; id: string; title: string; sub: string; archived?: boolean };
type Props = { organizationId: string; features: BusinessFeatures; navigate: (section: string) => void; section: string };

import { cleanTerm, digitsPattern } from "./search-math";
export { cleanTerm, digitsPattern };
const name = (r: any) => `${r?.first_name || ""} ${r?.last_name || ""}`.trim() || r?.email || "No name";
const place = (p: any) => [p?.address_line1, p?.city].filter(Boolean).join(", ");

async function searchAll(orgId: string, raw: string, features: BusinessFeatures, arch = true): Promise<Hit[]> {
  const q = cleanTerm(raw);
  if (q.length < 2) return [];
  const like = `%${q}%`,
    digits = digitsPattern(q),
    words = q.split(" "),
    num = /^#?\d{1,7}$/.test(raw.trim()) ? Number(raw.trim().replace("#", "")) : null;
  const personOr = [`first_name.ilike.${like}`, `last_name.ilike.${like}`, `email.ilike.${like}`, `phone.ilike.${like}`, digits && `phone.ilike.${digits}`].filter(Boolean).join(",");
  const can = (route: string) => screenAvailable(route, features);
  const A = arch ? ",archived_at" : "";
  const jobs: PromiseLike<any>[] = [
    // People by name, email or phone; "Sam Lee" also matches first + last name.
    db.from("members").select(`id,first_name,last_name,email,phone,status,customer_type${A}`).eq("organization_id", orgId).or(personOr).limit(8),
    words.length > 1
      ? db.from("members").select(`id,first_name,last_name,email,phone,status,customer_type${A}`).eq("organization_id", orgId).ilike("first_name", `%${words[0]}%`).ilike("last_name", `%${words[words.length - 1]}%`).limit(8)
      : Promise.resolve({ data: [] }),
    // People by address.
    db.from("properties").select(`member_id,address_line1,city,members!inner(id,first_name,last_name,email,status,customer_type,organization_id${A})`).eq("members.organization_id", orgId).or(`address_line1.ilike.${like},city.ilike.${like}`).limit(8),
    can("Leads")
      ? db.from("leads").select(`id,first_name,last_name,email,phone,status,address_line1,city${A}`).eq("organization_id", orgId).or(`${personOr},address_line1.ilike.${like}`).limit(6)
      : Promise.resolve({ data: [] }),
    can("Estimates")
      ? db.from("estimates").select(`id,number,title,status${A},members(first_name,last_name)`).eq("organization_id", orgId).or(num != null ? `number.eq.${num},title.ilike.${like}` : `title.ilike.${like}`).limit(6)
      : Promise.resolve({ data: [] }),
    can("Jobs")
      ? db.from("jobs").select(`id,title,status,scheduled_start${A},members(first_name,last_name)`).eq("organization_id", orgId).ilike("title", like).limit(6)
      : Promise.resolve({ data: [] }),
    can("Invoices")
      ? db.from("invoices").select(`id,number,title,status,total${A},members(first_name,last_name)`).eq("organization_id", orgId).or(num != null ? `number.eq.${num},title.ilike.${like}` : `title.ilike.${like}`).limit(6)
      : Promise.resolve({ data: [] }),
  ];
  const settled = await Promise.all(jobs);
  // Before the archive SQL runs, archived_at doesn't exist: search again without it.
  if (arch && settled.some((r) => r?.error && /archived_at/.test(r.error.message || ""))) return searchAll(orgId, raw, features, false);
  const people = new Map<string, any>();
  for (const m of [...(settled[0].data || []), ...(settled[1].data || [])]) people.set(m.id, { ...m, _sub: m.email || m.phone || "" });
  for (const p of settled[2].data || []) if (!people.has(p.member_id)) people.set(p.member_id, { ...p.members, _sub: place(p) });
  const personKind = (m: any): RecentKind => (m.customer_type === "one_time" ? "customer" : "member");
  const hits: Hit[] = [];
  for (const m of people.values()) {
    const k = personKind(m);
    if (k === "member" && !can("Members")) continue;
    if (k === "customer" && !can("Customers")) continue;
    hits.push({ kind: k, id: m.id, title: name(m), sub: [KIND_LABEL[k], m._sub].filter(Boolean).join(" · "), archived: Boolean(m.archived_at) });
  }
  for (const l of settled[3].data || []) hits.push({ kind: "lead", id: l.id, title: name(l), sub: ["Lead", l.status, l.phone || l.email || place(l)].filter(Boolean).join(" · "), archived: Boolean(l.archived_at) });
  for (const e of settled[4].data || []) hits.push({ kind: "estimate", id: e.id, title: `Estimate #${e.number ?? "—"} · ${e.title || "Estimate"}`, sub: [name(e.members), e.status].filter(Boolean).join(" · "), archived: Boolean(e.archived_at) });
  for (const j of settled[5].data || []) hits.push({ kind: "job", id: j.id, title: j.title || "One-time job", sub: ["Job", name(j.members), j.status?.replace(/_/g, " ")].filter(Boolean).join(" · "), archived: Boolean(j.archived_at) });
  for (const i of settled[6].data || []) hits.push({ kind: "invoice", id: i.id, title: `Invoice #${i.number ?? "—"} · ${i.title || "Invoice"}`, sub: [name(i.members), i.status, i.total != null ? `$${Number(i.total).toFixed(2)}` : ""].filter(Boolean).join(" · "), archived: Boolean(i.archived_at) });
  // Live records first, archived ones after.
  return hits.sort((a, b) => Number(Boolean(a.archived)) - Number(Boolean(b.archived)));
}

export default function GlobalSearch({ organizationId, features, navigate, section }: Props) {
  const [open, setOpen] = useState(false),
    [q, setQ] = useState(""),
    [hits, setHits] = useState<Hit[]>([]),
    [busy, setBusy] = useState(false),
    [active, setActive] = useState(0),
    [recent, setRecent] = useState<RecentRecord[]>([]),
    input = useRef<HTMLInputElement>(null),
    seq = useRef(0);
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  // Ctrl+K / ⌘K anywhere; "/" when you're not typing in a box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.closest("input, textarea, select, [contenteditable=true]") != null);
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect -- reset the panel each time it opens */
    setRecent(readRecent());
    setQ("");
    setHits([]);
    setActive(0);
    /* eslint-enable react-hooks/set-state-in-effect */
    document.documentElement.classList.add("rw-search-open");
    setTimeout(() => input.current?.focus(), 0);
    return () => document.documentElement.classList.remove("rw-search-open");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const term = q.trim();
    if (cleanTerm(term).length < 2) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear results for a too-short search
      setHits([]);
      setBusy(false);
      return;
    }
    const n = ++seq.current;
    setBusy(true);
    const t = setTimeout(async () => {
      const found = await searchAll(organizationId, term, features).catch(() => []);
      if (n !== seq.current) return;
      setHits(found);
      setActive(0);
      setBusy(false);
    }, 220);
    return () => clearTimeout(t);
  }, [q, open, organizationId, features]);

  const list: Hit[] = useMemo(
    () => (q.trim().length >= 2 ? hits : recent.map((r) => ({ kind: r.kind, id: r.id, title: r.title, sub: r.sub || KIND_LABEL[r.kind] }))),
    [q, hits, recent],
  );

  const go = (h: Hit) => {
    setOpen(false);
    rememberRecent({ kind: h.kind, id: h.id, title: h.title, sub: h.sub });
    const target = recentTarget(h.kind, h.id);
    openRecord((s) => s !== section && navigate(s), target);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") setOpen(false);
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(list.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && list[active]) {
      e.preventDefault();
      go(list[active]);
    }
  };

  useEffect(() => {
    document.getElementById(`gs-hit-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <>
      <button type="button" className="gs-open" onClick={() => setOpen(true)} aria-label="Search everything" aria-keyshortcuts={isMac ? "Meta+K" : "Control+K"}>
        <Icon name="search" size={18} />
        <span className="gs-open-label">Search</span>
        <kbd className="gs-kbd">{isMac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      {open && (
        <div className="ds-modal-layer gs-layer">
          <button className="ds-modal-backdrop" aria-label="Close search" onClick={() => setOpen(false)} />
          <div className="gs-panel" role="dialog" aria-modal="true" aria-label="Search everything">
            <div className="gs-input-row">
              <Icon name="search" size={20} />
              <input
                ref={input}
                role="combobox"
                aria-expanded={list.length > 0}
                aria-controls="gs-results"
                aria-activedescendant={list[active] ? `gs-hit-${active}` : undefined}
                placeholder="Search people, leads, estimates, jobs, invoices…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={onKeyDown}
                autoComplete="off"
                spellCheck={false}
              />
              {busy && <span className="gs-spin" aria-label="Searching" />}
              <button type="button" className="gs-close" onClick={() => setOpen(false)} aria-label="Close search">
                <span className="gs-esc">Esc</span>
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="gs-results" id="gs-results" role="listbox" aria-label={q.trim().length >= 2 ? "Results" : "Recently viewed"}>
              {q.trim().length < 2 ? (
                recent.length ? (
                  <p className="gs-heading">Recently viewed</p>
                ) : (
                  <p className="gs-empty">Type a name, phone, email, address or number. Records you open show up here for next time.</p>
                )
              ) : !busy && !hits.length ? (
                <p className="gs-empty">Nothing matches “{q.trim()}”.</p>
              ) : null}
              {list.map((h, i) => (
                <button
                  type="button"
                  key={`${h.kind}:${h.id}`}
                  id={`gs-hit-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={`gs-hit${i === active ? " is-active" : ""}${h.archived ? " is-archived" : ""}`}
                  onMouseMove={() => setActive(i)}
                  onClick={() => go(h)}
                >
                  <span className={`gs-hit-icon is-${h.kind}`}>
                    <Icon name={KIND_ICON[h.kind]} size={17} />
                  </span>
                  <span className="gs-hit-text">
                    <b>{h.title}</b>
                    <small>
                      {h.sub}
                      {h.archived ? " · Archived" : ""}
                    </small>
                  </span>
                  <Icon name="chevron" size={16} />
                </button>
              ))}
            </div>
            <div className="gs-foot">
              <span>
                <kbd>↑</kbd> <kbd>↓</kbd> to move
              </span>
              <span>
                <kbd>Enter</kbd> to open
              </span>
              <span>
                <kbd>/</kbd> or <kbd>{isMac ? "⌘K" : "Ctrl K"}</kbd> opens search anywhere
              </span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
