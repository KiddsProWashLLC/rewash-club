import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { orgTwilio } from "./twilio-accounts.ts";
import { crmLocked, LOCKED_MESSAGE } from "./crm-guard.ts";
export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
export const adminClient = () =>
  createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
export const twilioConfigured = () =>
  Boolean(
    Deno.env.get("TWILIO_ACCOUNT_SID") && Deno.env.get("TWILIO_AUTH_TOKEN"),
  );
/**
 * Which Twilio account a request runs as. Each company texts from its own
 * subaccount so one company's flagged traffic can't take the others down.
 * The main account's own creds are used for platform texts and for the
 * companies set up before subaccounts (see _shared/twilio-accounts.ts).
 */
export type TwilioCreds = { accountSid: string; authToken: string };
export const mainTwilioCreds = (): TwilioCreds => ({
  accountSid: Deno.env.get("TWILIO_ACCOUNT_SID") || "",
  authToken: Deno.env.get("TWILIO_AUTH_TOKEN") || "",
});
export const twilioRequest = async (
  path: string,
  init: RequestInit = {},
  creds: TwilioCreds = mainTwilioCreds(),
) => {
  const headers = new Headers(init.headers);
  headers.set(
    "Authorization",
    `Basic ${btoa(`${creds.accountSid}:${creds.authToken}`)}`,
  );
  if (init.body && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/x-www-form-urlencoded");
  const origin =
    path.startsWith("/v1/Services") || path.startsWith("/v1/a2p")
      ? "https://messaging.twilio.com"
      : "https://api.twilio.com";
  const response = await fetch(`${origin}${path}`, { ...init, headers }),
    data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      data?.message || `Twilio request failed (${response.status}).`,
    );
  return data;
};
export const twilioJsonRequest = async (
  path: string,
  body: Record<string, unknown>,
  creds: TwilioCreds = mainTwilioCreds(),
) => {
  const response = await fetch(`https://trusthub.twilio.com${path}`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${creds.accountSid}:${creds.authToken}`)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }),
    data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      data?.message ||
        data?.detail ||
        `Twilio compliance request failed (${response.status}).`,
    );
  return data;
};
/** The Messages endpoint for the account in `creds`. */
export const messagesPath = (creds: TwilioCreds) =>
  `/2010-04-01/Accounts/${creds.accountSid}/Messages.json`;
export const statusCallbackUrl = () =>
  `${(Deno.env.get("TWILIO_WEBHOOK_BASE_URL") || `${Deno.env.get("SUPABASE_URL")}/functions/v1`).replace(/\/$/, "")}/twilio-status`;
export const normalizePhone = (value: string) => {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (value.startsWith("+") && digits.length >= 10) return `+${digits}`;
  return "";
};
export const authenticateAdmin = async (req: Request, manage = false) => {
  const admin = adminClient(),
    token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
  const {
    data: { user },
    error,
  } = await admin.auth.getUser(token);
  if (error || !user || user.app_metadata?.role !== "admin")
    return {
      error: json(
        {
          ok: false,
          error: { code: "unauthorized", message: "Admin access required." },
        },
        403,
      ),
    };
  let organizationId = String(user.app_metadata?.organization_id || "");
  let role = "";
  const { data: membership } = await admin
    .from("organization_users")
    .select("organization_id,role")
    .eq("auth_user_id", user.id)
    .eq(
      "organization_id",
      organizationId || "00000000-0000-0000-0000-000000000000",
    )
    .maybeSingle();
  if (membership) {
    organizationId = membership.organization_id;
    role = membership.role;
  } else if (user.app_metadata?.platform_role === "owner" && organizationId)
    role = "owner";
  if (
    !organizationId ||
    !role ||
    (manage && !["owner", "admin"].includes(role))
  )
    return {
      error: json(
        {
          ok: false,
          error: {
            code: "forbidden",
            message: "You do not have permission to manage company messaging.",
          },
        },
        403,
      ),
    };
  if (await crmLocked(admin, organizationId, user))
    return {
      error: json({ ok: false, error: { code: "crm_locked", message: LOCKED_MESSAGE } }, 402),
    };
  return { admin, user, organizationId, role };
};
export const configurationRequired = () =>
  json(
    {
      ok: false,
      error: {
        code: "provider_configuration_required",
        message:
          "Twilio provider credentials have not been configured for ReWash yet. Add the server-side account SID and auth token, then try again.",
      },
    },
    503,
  );

export async function sendTransactionalSms(
  admin: ReturnType<typeof adminClient>,
  organizationId: string,
  member: { id: string; phone?: string | null; first_name?: string | null; last_name?: string | null },
  body: string,
  automationKey: string,
  /**
   * Staff confirmed the customer gave this number and asked for this one
   * message by text (e.g. the estimate they requested). Allows a text to a
   * customer who hasn't opted in yet, never to one who replied STOP, and
   * does not opt them in to anything else.
   */
  customerRequested?: { actorAuthUserId: string | null; note: string } | null,
) {
  const to = normalizePhone(member.phone || "");
  if (!to) return { skipped: true, reason: "missing_phone" };
  const [{ data: settings }, { data: number }, { data: preference }] = await Promise.all([
    admin.from("organization_messaging_settings").select("status,outbound_enabled,messaging_service_sid").eq("organization_id", organizationId).maybeSingle(),
    admin.from("organization_phone_numbers").select("phone_number").eq("organization_id", organizationId).eq("is_primary", true).eq("status", "active").maybeSingle(),
    admin.from("customer_communication_preferences").select("sms_consent_status").eq("member_id", member.id).maybeSingle(),
  ]);
  if (preference?.sms_consent_status === "opted_out") return { skipped: true, reason: "opted_out" };
  if (preference?.sms_consent_status !== "opted_in" && !customerRequested) return { skipped: true, reason: "consent_required" };
  if (!settings?.outbound_enabled || settings.status !== "active" || !settings.messaging_service_sid || !number?.phone_number)
    return { skipped: true, reason: "messaging_not_active" };
  const twilio = await orgTwilio(admin, organizationId);
  if (twilio.paused) return { skipped: true, reason: "texting_paused" };
  const contactName = `${member.first_name || ""} ${member.last_name || ""}`.trim() || to;
  const { data: conversation, error: conversationError } = await admin.from("conversations").upsert({ organization_id: organizationId, member_id: member.id, channel: "sms", normalized_phone: to, contact_name: contactName, status: "open", updated_at: new Date().toISOString() }, { onConflict: "organization_id,channel,normalized_phone" }).select().single();
  if (conversationError) throw conversationError;
  const provider = await twilioRequest(messagesPath(twilio.creds), { method: "POST", body: new URLSearchParams({ To: to, MessagingServiceSid: settings.messaging_service_sid, Body: body, StatusCallback: statusCallbackUrl() }) }, twilio.creds);
  const { data: message, error } = await admin.from("messages").insert({ organization_id: organizationId, conversation_id: conversation.id, member_id: member.id, sender_type: "staff", body, channel: "sms", direction: "outbound", message_type: "automated", from_phone: number.phone_number, to_phone: to, provider: "twilio", provider_message_sid: provider.sid, provider_status: provider.status || "queued", is_automated: true, automation_key: automationKey, sent_at: new Date().toISOString() }).select().single();
  if (error) throw error;
  if (customerRequested && preference?.sms_consent_status !== "opted_in")
    await admin.from("messaging_audit_events").insert({
      organization_id: organizationId,
      actor_auth_user_id: customerRequested.actorAuthUserId,
      event_type: "sms_sent_at_customer_request",
      target_type: "member",
      target_id: member.id,
      metadata: { phone: to, note: customerRequested.note, automation_key: automationKey, message_id: message?.id || null },
    });
  return { sent: true, message };
}
