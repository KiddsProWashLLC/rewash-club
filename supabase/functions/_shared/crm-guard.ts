// Server-side CRM lock. The admin app hides everything but Billing when a
// company's ReWash Club subscription has lapsed; these checks make the staff
// actions that cost money or reach customers (sending estimates, invoices,
// agreements, texts, campaigns) refuse too, so the lock can't be skipped by
// calling the functions directly. The member portal and customer pages are
// never locked. The platform owner is never locked out.
import { crmAccess } from "./crm-access.mjs";

export const LOCKED_MESSAGE =
  "Your ReWash Club subscription has ended. Open Settings > Billing to turn it back on.";

export async function crmLocked(admin: any, organizationId: string | null | undefined, user?: any): Promise<boolean> {
  if (!organizationId) return false;
  if (user?.app_metadata?.platform_role === "owner") return false;
  const { data, error } = await admin.from("crm_subscriptions").select("*").eq("organization_id", organizationId).maybeSingle();
  if (error || !data) return false;
  return Boolean(crmAccess(data).locked);
}
