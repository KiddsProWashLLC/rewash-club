/* eslint-disable @typescript-eslint/no-explicit-any -- people rows are untyped Supabase rows */
// Duplicate matching for Merge. No imports, so node --test can load it.

const digits = (s: unknown) => String(s || "").replace(/\D/g, "").slice(-10);
const norm = (s: unknown) => String(s || "").trim().toLowerCase();
const personName = (m: any) => `${m?.first_name || ""} ${m?.last_name || ""}`.trim();

/** How alike two people are, for "possible duplicates" suggestions. 0 = not at all. */
export function sameness(a: any, b: any): number {
  let s = 0;
  if (norm(a.email) && norm(a.email) === norm(b.email)) s += 5;
  if (digits(a.phone).length === 10 && digits(a.phone) === digits(b.phone)) s += 5;
  const na = norm(personName(a)),
    nb = norm(personName(b));
  if (na && na === nb) s += 3;
  else if (norm(a.last_name) && norm(a.last_name) === norm(b.last_name)) s += 1;
  const sa = norm(a.properties?.[0]?.address_line1),
    sb = norm(b.properties?.[0]?.address_line1);
  if (sa && sa === sb) s += 3;
  return s;
}

/** Which record to keep by default: the one with a plan, then a portal login, then the older one. */
export function suggestKeep(a: any, b: any): [any, any] {
  const score = (m: any) => (m.customer_type !== "one_time" ? 4 : 0) + (m.auth_user_id ? 2 : 0) + (m.archived_at ? -3 : 0);
  if (score(a) !== score(b)) return score(a) > score(b) ? [a, b] : [b, a];
  return String(a.created_at || "") <= String(b.created_at || "") ? [a, b] : [b, a];
}

