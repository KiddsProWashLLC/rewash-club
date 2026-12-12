"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Archive instead of delete. Archiving hides a record from its list (and from
// search results) but keeps all of its history; Restore brings it back. Every
// archive shows a toast with Undo.
import { supabase as db } from "./supabase";
import { toastWithAction } from "./toast";
import { ARCHIVE_SQL_HINT, archiveMissing } from "./list-tools";

export type ArchiveTable = "members" | "estimates" | "jobs" | "invoices" | "leads";

/** Sets or clears archived_at on rows of one table. Returns an error message, or "" when it worked. */
export async function setArchived(table: ArchiveTable, ids: string[], archived: boolean): Promise<string> {
  if (!ids.length) return "";
  const { data, error } = await db
    .from(table)
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .in("id", ids)
    .select("id");
  if (error) return archiveMissing(error.message) ? ARCHIVE_SQL_HINT : error.message;
  if ((data || []).length < ids.length) return "Some of them could not be changed (you may not have access).";
  return "";
}

/** Plan members on an active plan can't be archived: their visits and billing would keep running out of sight. */
export function archiveBlocker(table: ArchiveTable, row: any): string {
  if (table === "members" && row?.customer_type !== "one_time" && ["active", "paused"].includes(String(row?.status || "")))
    return `${row.first_name || "This member"} is still on a plan. Cancel the plan first, then archive.`;
  return "";
}

/**
 * Archives rows and shows "Archived … [Undo]". `after` reloads the screen;
 * it runs after the archive and again after an undo.
 */
export async function archiveWithUndo(opts: {
  table: ArchiveTable;
  ids: string[];
  label: string;
  showToast: (s: string) => void;
  after: () => unknown;
}): Promise<boolean> {
  const { table, ids, label, showToast, after } = opts;
  const err = await setArchived(table, ids, true);
  if (err) {
    showToast(err.startsWith("Archiving needs") ? err : `Could not archive: ${err}`);
    return false;
  }
  await after();
  toastWithAction(`Archived ${label}. Find it under Archived.`, {
    label: "Undo",
    run: async () => {
      const back = await setArchived(table, ids, false);
      showToast(back ? `Could not undo: ${back}` : `Restored ${label}.`);
      await after();
    },
  });
  return true;
}

export async function restore(opts: { table: ArchiveTable; ids: string[]; label: string; showToast: (s: string) => void; after: () => unknown }) {
  const err = await setArchived(opts.table, opts.ids, false);
  opts.showToast(err ? `Could not restore: ${err}` : `Restored ${opts.label}.`);
  if (!err) await opts.after();
  return !err;
}
