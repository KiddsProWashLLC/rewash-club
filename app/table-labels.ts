"use client";
// On phones and the iPhone Duo every table turns into stacked cards
// (app/theme/fit.css). Each cell shows its column's heading as a label, so
// this copies the heading text onto the cells as data-label. One watcher
// for the whole page keeps tables that load or change later labeled too.
import { useEffect } from "react";

function labelTable(table: HTMLTableElement) {
  const heads = table.tHead?.rows[0]?.cells;
  if (!heads) return;
  // Headings that span several columns (rare) repeat for each one.
  const labels: string[] = [];
  for (const th of Array.from(heads)) {
    const text = (th.getAttribute("aria-label") || th.textContent || "").trim().replace(/\s+/g, " ");
    for (let i = 0; i < (th.colSpan || 1); i++) labels.push(text);
  }
  for (const body of Array.from(table.tBodies))
    for (const row of Array.from(body.rows)) {
      let col = 0;
      for (const cell of Array.from(row.cells)) {
        const label = cell.colSpan > 1 ? "" : labels[col] || "";
        if (cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label);
        col += cell.colSpan || 1;
      }
    }
}

export function labelTables(root: ParentNode = document) {
  root.querySelectorAll<HTMLTableElement>("table.ds-table").forEach(labelTable);
}

/** Keeps every table on the page labeled while the component is shown. */
export function useTableLabels() {
  useEffect(() => {
    let frame = 0;
    const run = () => {
      frame = 0;
      labelTables();
    };
    run();
    const watcher = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(run);
    });
    watcher.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      watcher.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
}
