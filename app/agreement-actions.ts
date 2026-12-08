"use client";
// Sending agreements to customers, shared by the agreement list, the
// agreement detail drawer and the New plan screen.
import { supabase as db } from "./supabase";

type Agreement = {
  id: string;
  member_id: string;
  title: string;
  status: string;
  members?: { email?: string | null } | null;
};

export type DeliveryResult = { ok: boolean; message: string; url?: string };

async function functionError(error: unknown, data: { error?: string } | null) {
  let message = data?.error || (error instanceof Error ? error.message : "");
  if (error && typeof error === "object" && "context" in error) {
    try {
      const details = await (error as { context: Response }).context.json();
      message = details?.error || message;
    } catch {
      // keep the message we have
    }
  }
  return message;
}

/** Mark a draft as sent. Agreements already out stay as they are. */
async function markSent(agreement: Agreement) {
  if (agreement.status !== "draft") return null;
  const sentAt = new Date().toISOString();
  const { error } = await db
    .from("service_agreements")
    .update({ status: "sent", sent_at: sentAt, updated_at: sentAt })
    .eq("id", agreement.id);
  return error;
}

/**
 * Email the agreement (and text it where the customer has opted in). The
 * agreement only moves to Sent once the email provider accepts the message.
 */
export async function emailAgreement(agreement: Agreement, programName: string): Promise<DeliveryResult> {
  const email = agreement.members?.email || "the customer";
  const { data, error } = await db.functions.invoke("send-agreement-email", {
    body: { agreement_id: agreement.id, origin: window.location.origin },
  });
  if (error || data?.error) {
    const reason = (await functionError(error, data)) || "Unknown provider error";
    return { ok: false, message: `The email to ${email} failed: ${reason}. Nothing was marked as sent. You can copy the link and send it yourself.` };
  }
  const statusError = await markSent(agreement);
  const [notice] = await Promise.all([
    db.from("notifications").insert({
      member_id: agreement.member_id,
      kind: "agreement",
      title: `Your ${programName} agreement is ready`,
      body: `${agreement.title} is ready to review and accept in your ${programName} portal.`,
      target_type: "agreement",
      target_id: agreement.id,
    }),
    db.from("service_agreement_events").insert({
      agreement_id: agreement.id,
      event_type: "sent",
      actor_type: "admin",
      note: `Email accepted by provider for ${email}${data?.email_id ? ` · Delivery ${data.email_id}` : ""}${data?.sms?.sent ? " · Text sent" : ""}`,
    }),
  ]);
  if (statusError) return { ok: false, message: `Email sent to ${email}, but the status could not be updated: ${statusError.message}` };
  return {
    ok: true,
    message: `Agreement sent by email${data?.sms?.sent ? " and text" : ""} to ${email}.${notice.error ? " The portal alert could not be created." : ""}`,
  };
}

/**
 * Create a fresh secure link for the admin to share themselves (for example
 * from their own phone). Earlier links stop working.
 */
export async function agreementLink(agreement: Agreement): Promise<DeliveryResult> {
  const { data, error } = await db.functions.invoke("send-agreement-email", {
    body: { agreement_id: agreement.id, origin: window.location.origin, delivery: "link" },
  });
  if (error || data?.error || !data?.url)
    return { ok: false, message: `The link could not be created: ${(await functionError(error, data)) || "Unknown error"}` };
  const statusError = await markSent(agreement);
  let copied = false;
  try {
    await navigator.clipboard.writeText(data.url);
    copied = true;
  } catch {
    copied = false;
  }
  return {
    ok: !statusError,
    url: data.url,
    message: statusError
      ? `Link created, but the status could not be updated: ${statusError.message}`
      : copied
        ? "Secure link copied. Paste it into a text or email. Earlier links no longer work."
        : "Secure link created. Copy it below. Earlier links no longer work.",
  };
}
