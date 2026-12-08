import { supabase as db } from "./supabase";

// Asks the server to text and email the member about a moved service or a
// changed visit date, and turns the result into a short line for the toast.

type Channel = { sent?: boolean; skipped?: boolean; reason?: string; error?: string } | undefined;

const SMS_REASONS: Record<string, string> = {
  consent_required: "no text consent on file for this member",
  messaging_not_active: "company texting isn't active yet (Settings > Communications)",
  missing_phone: "no mobile number on file",
};
const EMAIL_REASONS: Record<string, string> = {
  member_preference: "member turned off email",
  missing_email: "no email on file",
  email_not_configured: "email isn't set up",
};

export function describeDelivery(sms: Channel, email: Channel) {
  const sent: string[] = [],
    notes: string[] = [];
  if (sms?.sent) sent.push("texted");
  else if (sms?.skipped) notes.push(`no text: ${SMS_REASONS[sms.reason || ""] || sms.reason}`);
  else if (sms?.error) notes.push(`text failed: ${sms.error}`);
  if (email?.sent) sent.push("emailed");
  else if (email?.skipped) notes.push(`no email: ${EMAIL_REASONS[email.reason || ""] || email.reason}`);
  else if (email?.error) notes.push(`email failed: ${email.error}`);
  const lead = sent.length ? `Member ${sent.join(" and ")}` : "Member was not texted or emailed";
  return notes.length ? `${lead} (${notes.join("; ")}).` : `${lead}.`;
}

export async function notifyVisitChange(body: {
  kind: "service_moved" | "visit_rescheduled";
  visit_id: string;
  service_id?: string;
  from_visit_id?: string;
  reason?: string;
  previous_start?: string | null;
}) {
  const { data, error } = await db.functions.invoke("notify-visit-change", {
    body: { ...body, origin: window.location.origin },
  });
  if (error || data?.error)
    return `Member was not texted or emailed: ${data?.error || error?.message || "notification failed"}.`;
  return describeDelivery(data?.sms, data?.email);
}
