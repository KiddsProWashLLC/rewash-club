// Records a customer's own "send me deals" choice from an estimate, a plan
// agreement or the portal. Optional, unchecked boxes only. Never re-opts in a
// number that replied STOP (they text START first) and never fails the page
// it's called from: marketing must not get in the way of an approval.
import { normalizePhone } from "./messaging.ts";

export async function recordMarketingOptIn(
  admin: any,
  member: { id: string; phone?: string | null; email?: string | null },
  organizationId: string,
  choice: { sms: boolean; email: boolean; source: string; note: string },
) {
  if (!choice.sms && !choice.email) return;
  try {
    const { data: pref } = await admin
      .from("customer_communication_preferences")
      .select("sms_consent_status")
      .eq("member_id", member.id)
      .maybeSingle();
    const now = new Date().toISOString();
    const row: Record<string, unknown> = { member_id: member.id, organization_id: organizationId, updated_at: now };
    const phone = normalizePhone(member.phone || "");
    if (choice.sms && phone && pref?.sms_consent_status !== "opted_out") {
      Object.assign(row, {
        normalized_phone: phone,
        marketing_sms_status: "opted_in",
        marketing_sms_source: choice.source,
        marketing_sms_note: choice.note.slice(0, 500),
        marketing_sms_at: now,
      });
    }
    if (choice.email && /@/.test(member.email || "")) {
      Object.assign(row, { marketing_email_status: "subscribed", marketing_email_source: choice.source, marketing_email_at: now });
    }
    if (Object.keys(row).length > 3)
      await admin.from("customer_communication_preferences").upsert(row, { onConflict: "member_id" });
  } catch (error) {
    console.warn("marketing opt-in not saved", error instanceof Error ? error.message : error);
  }
}
