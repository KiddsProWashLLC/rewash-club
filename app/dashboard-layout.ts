// Saved card choices for the home Dashboard and the Reports overview. Both
// live in one row per admin (business_dashboard_layouts.cards): home
// Dashboard entries start with "home:", everything else belongs to the
// Reports overview. Each side saves only its own entries and keeps the rest.
import { supabase as db } from "./supabase";

export const HOME_PREFIX = "home:";
export const isHomeEntry = (entry: string) => entry.startsWith(HOME_PREFIX);

export async function readLayout(organizationId: string, userId: string): Promise<string[] | null> {
  if (!userId) return null;
  const { data } = await db
    .from("business_dashboard_layouts")
    .select("cards")
    .eq("organization_id", organizationId)
    .eq("auth_user_id", userId)
    .maybeSingle();
  return Array.isArray(data?.cards) ? data.cards.map(String) : null;
}

/** Saves one side's entries, keeping the other side's. Returns an error message or "". */
export async function saveLayoutPart(organizationId: string, userId: string, home: boolean, entries: string[]): Promise<string> {
  if (!userId) return "";
  const current = (await readLayout(organizationId, userId)) || [];
  const others = current.filter((entry) => isHomeEntry(entry) !== home);
  const { error } = await db
    .from("business_dashboard_layouts")
    .upsert(
      { organization_id: organizationId, auth_user_id: userId, cards: [...others, ...entries], updated_at: new Date().toISOString() },
      { onConflict: "organization_id,auth_user_id" },
    );
  return error ? error.message : "";
}
