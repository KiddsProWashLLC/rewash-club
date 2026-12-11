import { supabase as db } from "./supabase";
import type { MemberChange } from "./member-change-copy";
import type { CustomerEventKey } from "../supabase/functions/_shared/customer-notifications.mjs";

// Tells a member about a change staff made to their service: a portal
// notification (unless the caller or a database function already made one),
// plus a text and an email through the notify-member-change function.
// Returns a short line for the staff toast saying what was sent.

type Channel = { sent?: boolean; skipped?: boolean; reason?: string; error?: string } | undefined;

const SMS_REASONS: Record<string, string> = {
  consent_required: "no text consent on file for this member",
  messaging_not_active: "company texting isn't active yet (Settings > Communications)",
  missing_phone: "no mobile number on file",
  texting_paused: "texting is paused for your company (contact ReWash Club support)",
  turned_off: "texts for this are off in Settings > Customer alerts",
};
const EMAIL_REASONS: Record<string, string> = {
  member_preference: "member turned off email",
  missing_email: "no email on file",
  email_not_configured: "email isn't set up",
  turned_off: "emails for this are off in Settings > Customer alerts",
};

export function describeDelivery(sms: Channel, email: Channel) {
  if (sms?.reason === "duplicate") return "Member was already told about this a few minutes ago.";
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

export async function alertMember(input: {
  memberId: string;
  event: CustomerEventKey;
  change: MemberChange;
  portal?: { kind: string; target_type?: string; target_id?: string } | false;
}) {
  const { memberId, event, change, portal } = input;
  if (portal)
    await db.from("notifications").insert({
      member_id: memberId,
      title: change.title,
      body: change.body,
      kind: portal.kind,
      target_type: portal.target_type,
      target_id: portal.target_id,
    });
  const { data, error } = await db.functions.invoke("notify-member-change", {
    body: { member_id: memberId, event, title: change.title, body: change.body, origin: window.location.origin },
  });
  if (error || data?.error)
    return `Member was not texted or emailed: ${data?.error || error?.message || "notification failed"}.`;
  return describeDelivery(data?.sms, data?.email);
}

// For fields that save on every keystroke or picker step: waits until edits to
// the same thing stop, then sends one alert built from the state before the
// first edit and after the last one.
const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; before: unknown }>();
export function alertMemberWhenSettled<T>(key: string, before: T, send: (before: T) => void, delayMs = 15000) {
  const existing = pending.get(key);
  if (existing) clearTimeout(existing.timer);
  const first = (existing ? existing.before : before) as T;
  pending.set(key, {
    before: first,
    timer: setTimeout(() => {
      pending.delete(key);
      send(first);
    }, delayMs),
  });
}
