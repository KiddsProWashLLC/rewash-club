// Supabase returns at most 1,000 rows per request. Lists that can grow past
// that (schedule, visits, counts) read page by page until a short page.
//
//   const { data, error } = await fetchAll(() =>
//     db.from("visits").select("*").eq("x", y).order("scheduled_start").order("id"));
//
// `build` must return a fresh query each call, ordered so pages don't overlap.
const PAGE = 1000;
const MAX_PAGES = 50; // 50,000 rows: a guard, not a real limit.

export async function fetchAll<T = any>(build: () => any): Promise<{ data: T[]; error: any }> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE;
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) return { data: rows, error };
    rows.push(...((data as T[]) || []));
    if (!data || data.length < PAGE) break;
  }
  return { data: rows, error: null };
}
