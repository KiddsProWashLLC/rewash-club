/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// A customer can have more than one service address. Sort each one's homes
// with the primary first, so `properties[0]` means the primary home
// everywhere. Kept tiny so the member portal can use it.
export function primaryFirst<T extends { properties?: any[] | null }>(rows: T[]): T[] {
  for (const r of rows || []) {
    if (Array.isArray(r?.properties) && r.properties.length > 1)
      r.properties = [...r.properties].sort(
        (a, b) => Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary)) || String(a.created_at || "").localeCompare(String(b.created_at || "")),
      );
  }
  return rows;
}
