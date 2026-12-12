"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Tools for lists of people (Members and Customers): bulk tag, export,
// archive, and merging two records that are the same person.
import { useMemo, useState, type ReactNode } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { BulkBar, downloadCsv, type CsvColumn, type Selection } from "./list-tools";
import { archiveBlocker, archiveWithUndo, restore } from "./archive";
import { personName } from "./sales-shared";
import { forgetRecent } from "./recent-records";

const digits = (s: unknown) => String(s || "").replace(/\D/g, "").slice(-10);
const norm = (s: unknown) => String(s || "").trim().toLowerCase();

/** Spreadsheet columns for people lists. */
export function peopleCsv(profiles: Map<string, any>, extra: CsvColumn<any>[] = []): CsvColumn<any>[] {
  return [
    ["First name", (m) => m.first_name],
    ["Last name", (m) => m.last_name],
    ["Email", (m) => m.email],
    ["Phone", (m) => m.phone],
    ["Company", (m) => profiles.get(m.id)?.company_name],
    ["Address", (m) => m.properties?.[0]?.address_line1],
    ["City", (m) => m.properties?.[0]?.city],
    ["State", (m) => m.properties?.[0]?.state],
    ["ZIP", (m) => m.properties?.[0]?.postal_code],
    ["Tags", (m) => profiles.get(m.id)?.tags || []],
    ["Lead source", (m) => profiles.get(m.id)?.lead_source],
    ...extra,
    ["Added", (m) => (m.created_at ? String(m.created_at).slice(0, 10) : "")],
    ["Archived", (m) => (m.archived_at ? "Yes" : "")],
  ];
}

/** Adds one tag to many people at once. */
async function addTag(organizationId: string, ids: string[], tag: string, profiles: Map<string, any>) {
  const rows = ids.map((id) => {
    const tags = [...new Set([...(profiles.get(id)?.tags || []), tag])];
    return { member_id: id, organization_id: organizationId, tags };
  });
  const { error } = await db.from("customer_profiles").upsert(rows, { onConflict: "member_id" });
  return error?.message || "";
}

/** The bar shown while people are ticked: Tag, Export, Archive (or Restore), Merge when exactly two. */
export function PeopleBulkBar({
  sel,
  rows,
  noun,
  organizationId,
  profiles,
  showToast,
  reload,
  csvName,
  csvColumns,
  showingArchived,
  onMerge,
}: {
  sel: Selection;
  rows: any[];
  noun: [string, string];
  organizationId: string;
  profiles: Map<string, any>;
  showToast: (s: string) => void;
  reload: () => unknown;
  csvName: string;
  csvColumns: CsvColumn<any>[];
  showingArchived: boolean;
  onMerge: (a: any, b: any) => void;
}) {
  const [tagging, setTagging] = useState(false),
    [tag, setTag] = useState(""),
    [busy, setBusy] = useState(false);
  const picked = rows.filter((r) => sel.has(r.id));
  const label = (list: any[]) => (list.length === 1 ? personName(list[0]) : `${list.length} ${noun[1]}`);
  const archive = async () => {
    const blocked = picked.filter((r) => archiveBlocker("members", r));
    const ok = picked.filter((r) => !archiveBlocker("members", r));
    if (!ok.length) return showToast(blocked.length === 1 ? archiveBlocker("members", blocked[0]) : `These ${noun[1]} are still on a plan. Cancel their plans first, then archive.`);
    setBusy(true);
    const done = await archiveWithUndo({ table: "members", ids: ok.map((r) => r.id), label: label(ok), showToast, after: reload });
    setBusy(false);
    if (done) {
      ok.forEach((r) => forgetRecent(r.customer_type === "one_time" ? "customer" : "member", r.id));
      sel.clear();
      if (blocked.length) setTimeout(() => showToast(`${blocked.length} still on a plan ${blocked.length === 1 ? "was" : "were"} not archived. Cancel the plan first.`), 400);
    }
  };
  const saveTag = async () => {
    const t = tag.trim();
    if (!t) return;
    setBusy(true);
    const err = await addTag(organizationId, picked.map((r) => r.id), t, profiles);
    setBusy(false);
    if (err) return showToast(`Tag not added: ${err}`);
    showToast(`Added the tag “${t}” to ${label(picked)}.`);
    setTag("");
    setTagging(false);
    await reload();
  };
  return (
    <BulkBar sel={sel} noun={noun}>
      {tagging ? (
        <form
          className="lt-tag-pick"
          onSubmit={(e) => {
            e.preventDefault();
            void saveTag();
          }}
        >
          <input autoFocus /* eslint-disable-line jsx-a11y/no-autofocus -- opened by the Tag button */ aria-label="Tag to add" placeholder="Tag name" value={tag} onChange={(e) => setTag(e.target.value)} maxLength={40} />
          <button className="ds-btn ds-btn-primary ds-btn-sm" disabled={busy || !tag.trim()}>
            Add tag
          </button>
          <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => setTagging(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <button type="button" className="ds-btn ds-btn-sm" onClick={() => setTagging(true)}>
          <Icon name="tag" size={15} /> Tag
        </button>
      )}
      <button
        type="button"
        className="ds-btn ds-btn-sm"
        onClick={() => {
          downloadCsv(csvName, csvColumns, picked);
          showToast(`Exported ${label(picked)}.`);
        }}
      >
        <Icon name="download" size={15} /> Export
      </button>
      {sel.count === 2 && (
        <button type="button" className="ds-btn ds-btn-sm" onClick={() => onMerge(picked[0], picked[1])}>
          <Icon name="merge" size={15} /> Merge
        </button>
      )}
      {showingArchived ? (
        <button
          type="button"
          className="ds-btn ds-btn-sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await restore({ table: "members", ids: picked.map((r) => r.id), label: label(picked), showToast, after: reload });
            setBusy(false);
            sel.clear();
          }}
        >
          <Icon name="undo" size={15} /> Restore
        </button>
      ) : (
        <button type="button" className="ds-btn ds-btn-sm" disabled={busy} onClick={() => void archive()}>
          <Icon name="archive" size={15} /> Archive
        </button>
      )}
    </BulkBar>
  );
}

// ---------------------------------------------------------------- merging

import { sameness, suggestKeep } from "./people-math";
export { sameness, suggestKeep };

const facts = (m: any) =>
  [
    m.customer_type === "one_time" ? "One-time customer" : `Plan member (${m.status || "unknown"})`,
    m.email,
    m.phone,
    [m.properties?.[0]?.address_line1, m.properties?.[0]?.city].filter(Boolean).join(", "),
    m.auth_user_id ? "Has a portal login" : "",
    m.archived_at ? "Archived" : "",
  ].filter(Boolean);

/**
 * Merge two records. Pick which one to keep; everything on the other (visits,
 * plans, estimates, jobs, invoices, payments, texts, notes, photos, files,
 * tasks, addresses) moves onto it and the other is removed.
 */
export function MergeDialog({
  first,
  second,
  everyone,
  showToast,
  onClose,
  onMerged,
}: {
  first: any;
  second?: any;
  everyone: any[];
  showToast: (s: string) => void;
  onClose: () => void;
  onMerged: (keptId: string) => unknown;
}) {
  const [other, setOther] = useState<any>(second || null),
    [keepId, setKeepId] = useState<string>(() => (second ? suggestKeep(first, second)[0].id : first.id)),
    [q, setQ] = useState(""),
    [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState("");
  const candidates = useMemo(() => {
    const term = norm(q);
    const others = everyone.filter((m) => m.id !== first.id);
    if (term)
      return others
        .filter((m) => `${personName(m)} ${m.email || ""} ${m.phone || ""} ${digits(m.phone)} ${m.properties?.[0]?.address_line1 || ""}`.toLowerCase().includes(term))
        .slice(0, 8);
    return others
      .map((m) => ({ m, s: sameness(first, m) }))
      .filter((x) => x.s >= 3)
      .sort((x, y) => y.s - x.s)
      .slice(0, 6)
      .map((x) => x.m);
  }, [q, everyone, first]);
  const keep = other ? (keepId === first.id ? first : other) : null,
    drop = other ? (keepId === first.id ? other : first) : null;
  const onPlan = (m: any) => m?.customer_type !== "one_time" && String(m?.status || "") === "active";
  const conflict = !keep || !drop ? "" : keep.auth_user_id && drop.auth_user_id && keep.auth_user_id !== drop.auth_user_id
    ? "Both records have their own portal login. Remove the login they don't use first, then merge."
    : onPlan(keep) && onPlan(drop)
      ? "Both records are on a plan. Cancel the extra plan first, then merge."
      : "";
  const run = async () => {
    if (!keep || !drop) return;
    setBusy(true);
    const { error } = await db.rpc("care_admin_merge_members", { p_keep: keep.id, p_drop: drop.id });
    setBusy(false);
    if (error)
      return showToast(
        /care_admin_merge_members|function .* does not exist|schema cache/i.test(error.message)
          ? "Merging needs the database update. Run supabase/migrations/20270113100000_crm_basics.sql in Supabase, then try again."
          : `Not merged: ${error.message}`,
      );
    forgetRecent(drop.customer_type === "one_time" ? "customer" : "member", drop.id);
    showToast(`Merged ${personName(drop)} into ${personName(keep)}.`);
    onClose();
    await onMerged(keep.id);
  };
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close merge" onClick={() => !busy && onClose()} />
      <div className="ds-modal pt-merge" role="dialog" aria-modal="true" aria-labelledby="merge-title">
        <h2 id="merge-title">Merge duplicate records</h2>
        {!other ? (
          <>
            <p className="ds-note">
              Which record is the same person as <b>{personName(first)}</b>?
            </p>
            <input autoFocus /* eslint-disable-line jsx-a11y/no-autofocus -- the dialog's only field */ className="pt-merge-search" placeholder="Search name, email, phone or address" value={q} onChange={(e) => setQ(e.target.value)} />
            {!q && candidates.length > 0 && <p className="pt-merge-hint">Possible duplicates</p>}
            <div className="pt-merge-list">
              {candidates.length ? (
                candidates.map((m) => (
                  <button
                    type="button"
                    key={m.id}
                    className="pt-merge-pick"
                    onClick={() => {
                      setOther(m);
                      setKeepId(suggestKeep(first, m)[0].id);
                    }}
                  >
                    <b>{personName(m)}</b>
                    <small>{facts(m).slice(0, 3).join(" · ")}</small>
                  </button>
                ))
              ) : (
                <p className="ds-note">{q ? "No one matches that search." : "No likely duplicates found. Search for the other record."}</p>
              )}
            </div>
            <div className="ds-form-actions">
              <button className="ds-btn" onClick={onClose}>
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="ds-note">Pick the record to keep. Everything on the other one moves to it, then the other one is removed.</p>
            <div className="pt-merge-pair" role="radiogroup" aria-label="Record to keep">
              {[first, other].map((m) => (
                <label key={m.id} className={`pt-merge-card${keepId === m.id ? " is-keep" : ""}`}>
                  <input type="radio" name="keep" checked={keepId === m.id} onChange={() => setKeepId(m.id)} />
                  <span className="pt-merge-badge">{keepId === m.id ? "Keep" : "Merge into the other"}</span>
                  <b>{personName(m)}</b>
                  {facts(m).map((f) => (
                    <small key={f}>{f}</small>
                  ))}
                </label>
              ))}
            </div>
            <ul className="pt-merge-moves">
              <li>
                Visits, plans, agreements, estimates, jobs, invoices, payments, texts, notes, photos, files and tasks on <b>{personName(drop)}</b> move to <b>{personName(keep)}</b>.
              </li>
              <li>Their addresses are added as extra addresses, and their tags are combined.</li>
              <li>Blank details on the record you keep (phone, member number, portal login) are filled in from the other one.</li>
              <li>This can&apos;t be undone.</li>
            </ul>
            {conflict && <p className="lt-archived-banner" role="alert">{conflict}</p>}
            <label className="ds-field">
              Type MERGE to confirm
              <input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoCapitalize="characters" />
            </label>
            <div className="ds-form-actions">
              {!second && (
                <button className="ds-btn ds-btn-ghost" disabled={busy} onClick={() => setOther(null)}>
                  Pick someone else
                </button>
              )}
              <button className="ds-btn" disabled={busy} onClick={onClose}>
                Cancel
              </button>
              <button className="ds-btn ds-btn-primary" disabled={busy || Boolean(conflict) || confirm.trim().toUpperCase() !== "MERGE"} onClick={() => void run()}>
                {busy ? "Merging…" : `Merge into ${personName(keep)}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Bulk bar for estimates, jobs, invoices and leads: Export, Archive (or Restore), plus any extra buttons. */
export function RecordBulkBar({
  sel,
  rows,
  table,
  noun,
  csvName,
  csvColumns,
  showingArchived,
  showToast,
  reload,
  children,
  archivable,
  blockedNote,
}: {
  sel: Selection;
  rows: any[];
  table: "estimates" | "jobs" | "invoices" | "leads";
  noun: [string, string];
  csvName: string;
  csvColumns: CsvColumn<any>[];
  showingArchived: boolean;
  showToast: (s: string) => void;
  reload: () => unknown;
  children?: ReactNode;
  /** Rows that may be archived (e.g. only paid or voided invoices); others are skipped with blockedNote. */
  archivable?: (row: any) => boolean;
  blockedNote?: string;
}) {
  const [busy, setBusy] = useState(false);
  const picked = rows.filter((r) => sel.has(r.id));
  const label = picked.length === 1 ? `1 ${noun[0]}` : `${picked.length} ${noun[1]}`;
  return (
    <BulkBar sel={sel} noun={noun}>
      {children}
      <button
        type="button"
        className="ds-btn ds-btn-sm"
        onClick={() => {
          downloadCsv(csvName, csvColumns, picked);
          showToast(`Exported ${label}.`);
        }}
      >
        <Icon name="download" size={15} /> Export
      </button>
      <button
        type="button"
        className="ds-btn ds-btn-sm"
        disabled={busy}
        onClick={async () => {
          const allowed = showingArchived || !archivable ? picked : picked.filter(archivable);
          if (!allowed.length) return showToast(blockedNote || "These can't be archived.");
          setBusy(true);
          const ids = allowed.map((r) => r.id);
          const ok = showingArchived
            ? await restore({ table, ids, label, showToast, after: reload })
            : await archiveWithUndo({ table, ids, label, showToast, after: reload });
          setBusy(false);
          if (ok) sel.clear();
          if (ok && allowed.length < picked.length) setTimeout(() => showToast(`${picked.length - allowed.length} skipped. ${blockedNote || ""}`.trim()), 400);
        }}
      >
        <Icon name={showingArchived ? "undo" : "archive"} size={15} /> {showingArchived ? "Restore" : "Archive"}
      </button>
    </BulkBar>
  );
}

/** Archive / Restore button for a record's drawer. onDone runs after it worked (close the drawer, reload). */
export function ArchiveRecordButton({
  table,
  row,
  label,
  showToast,
  reload,
  onArchived,
  className = "ds-btn ds-btn-ghost",
}: {
  table: "estimates" | "jobs" | "invoices" | "leads";
  row: any;
  label: string;
  showToast: (s: string) => void;
  reload: () => unknown;
  onArchived?: () => void;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  if (!row?.id) return null;
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        if (row.archived_at) await restore({ table, ids: [row.id], label, showToast, after: reload });
        else if (await archiveWithUndo({ table, ids: [row.id], label, showToast, after: reload })) onArchived?.();
        setBusy(false);
      }}
    >
      <Icon name={row.archived_at ? "undo" : "archive"} size={15} /> {row.archived_at ? "Restore" : "Archive"}
    </button>
  );
}
