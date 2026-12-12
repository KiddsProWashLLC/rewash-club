// Pure list helpers (sorting and CSV) shared by the list tools. No imports, so node --test can load them.

export type SortState = { key: string; dir: "asc" | "desc" } | null;
export type SortValue = string | number | null | undefined;

const compare = (a: SortValue, b: SortValue) => {
  const ea = a == null || a === "",
    eb = b == null || b === "";
  // Blanks always go last, whichever way the column is sorted.
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "en-US", { numeric: true, sensitivity: "base" });
};

/** Sorts rows by one of `getters`. With no sort picked the rows keep their order. */
export function sortRows<T>(rows: T[], sort: SortState, getters: Record<string, (row: T) => SortValue>): T[] {
  if (!sort || !getters[sort.key]) return rows;
  const get = getters[sort.key],
    sign = sort.dir === "asc" ? 1 : -1;
  return rows
    .map((row, i) => ({ row, i, v: get(row) }))
    .sort((x, y) => {
      const blankX = x.v == null || x.v === "",
        blankY = y.v == null || y.v === "";
      if (blankX || blankY) return blankX === blankY ? x.i - y.i : blankX ? 1 : -1;
      return sign * compare(x.v, y.v) || x.i - y.i;
    })
    .map((x) => x.row);
}

export type CsvColumn<T> = [label: string, value: (row: T) => unknown];

const cell = (v: unknown) => {
  const s = v == null ? "" : Array.isArray(v) ? v.join("; ") : String(v);
  // Spreadsheet apps run cells that start with = + - @ as formulas.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsvText<T>(columns: CsvColumn<T>[], rows: T[]): string {
  return [columns.map(([label]) => cell(label)).join(","), ...rows.map((r) => columns.map(([, f]) => cell(f(r))).join(","))].join("\r\n");
}

