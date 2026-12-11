import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  authenticateAdmin,
  cors,
  json,
  sendTransactionalSms,
} from "../_shared/messaging.ts";
import {
  buildMemberChangeMessage,
  changeKey,
  DUPLICATE_WINDOW_MINUTES,
} from "../_shared/member-change-message.mjs";
import { CUSTOMER_EVENTS, customerSettings } from "../_shared/customer-notifications.mjs";
import { isOneTimeCustomer } from "../_shared/sales-math.mjs";

// Texts and emails a member about a change staff made to their service: a
// visit's date, window, technician or status, a service added, removed or
// moved, a visit removed, a touch-up update, a report published, or a plan
// paused or cancelled. The admin app calls it right after saving, with the
// same title and body the member sees in the portal. Returns what happened on
// each channel so staff see why a text was skipped.

const escape = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c]!,
  );

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = await authenticateAdmin(req);
    if ("error" in auth) return auth.error;
    const { admin, organizationId } = auth;
    const input = await req.json();
    const memberId = String(input.member_id || "");
    const title = String(input.title || "").trim();
    const body = String(input.body || "").trim();
    if (!memberId || !title || title.length > 160 || body.length > 600)
      return json({ error: "A member and a short title are required." }, 400);

    const { data: member } = await admin
      .from("members")
      .select(
        "id,organization_id,customer_type,first_name,last_name,email,phone,notification_email,organizations!inner(name,slug,logo_url,primary_color,support_email),properties(address_line1)",
      )
      .eq("id", memberId)
      .maybeSingle();
    if (!member) return json({ error: "Member could not be found." }, 404);
    if (member.organization_id !== organizationId)
      return json({ error: "You do not have access to this member." }, 403);
    const organization: any = member.organizations;

    // The company chooses in Settings > Customer alerts which kinds of change
    // are texted and which are emailed. Unknown or missing events send both.
    const event = String(input.event || "");
    const { data: settingsRow } = await admin
      .from("organization_customer_notification_settings")
      .select("event_channels")
      .eq("organization_id", organizationId)
      .maybeSingle();
    const allowed = CUSTOMER_EVENTS.some((e) => e.key === event)
      ? customerSettings(settingsRow).channels[event]
      : { sms: true, email: true };

    const origin = String(input.origin || "https://app.rewashclub.com").replace(/\/$/, "");
    // One-time customers have no portal login, so they never get a portal link.
    const hasPortal = !isOneTimeCustomer(member);
    const portalUrl = hasPortal ? `${origin}/portal/${organization.slug}` : "";
    const copy = buildMemberChangeMessage({
      organizationName: organization.name,
      firstName: member.first_name,
      title,
      body,
      portalUrl,
    });

    const key = changeKey(member.id, title, body);
    const since = new Date(Date.now() - DUPLICATE_WINDOW_MINUTES * 60_000).toISOString();
    const { count } = await admin
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("member_id", member.id)
      .eq("automation_key", key)
      .gte("created_at", since);
    if ((count || 0) > 0)
      return json({
        ok: true,
        sms: { skipped: true, reason: "duplicate" },
        email: { skipped: true, reason: "duplicate" },
      });

    let sms: unknown = { skipped: true, reason: "turned_off" };
    if (allowed.sms) try {
      sms = await sendTransactionalSms(admin, organizationId, member, copy.sms, key);
    } catch (error) {
      sms = { sent: false, error: error instanceof Error ? error.message : "Text could not be sent." };
    }

    let email: unknown;
    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!allowed.email) email = { skipped: true, reason: "turned_off" };
    else if (member.notification_email === false) email = { skipped: true, reason: "member_preference" };
    else if (!member.email) email = { skipped: true, reason: "missing_email" };
    else if (!resendKey) email = { skipped: true, reason: "email_not_configured" };
    else {
      const configuredFrom = Deno.env.get("VISIT_EMAIL_FROM") || "ReWash Club <info@kiddsprowash.com>";
      const fromAddress = configuredFrom.match(/<([^>]+)>/)?.[1] || configuredFrom;
      const color = organization.primary_color || "#087f95";
      const property: any = Array.isArray(member.properties) ? member.properties[0] : member.properties;
      const html = `<!doctype html><html><body style="margin:0;background:#f3f7f8;font-family:Arial,sans-serif;color:#163f49"><div style="max-width:590px;margin:34px auto;background:#fff;border:1px solid #dce7e9;border-radius:20px;overflow:hidden"><div style="height:8px;background:${escape(color)}"></div><div style="padding:30px">${organization.logo_url ? `<img src="${escape(organization.logo_url)}" alt="${escape(organization.name)}" style="display:block;max-width:150px;max-height:76px;margin-bottom:24px">` : `<div style="font-size:20px;font-weight:800;margin-bottom:24px">${escape(organization.name)}</div>`}<h1 style="font-size:26px;line-height:1.2;margin:0 0 14px">${escape(copy.headline)}</h1><p style="font-size:16px;line-height:1.6;color:#4f686f">${escape(copy.greeting)}</p>${copy.body ? `<p style="font-size:16px;line-height:1.6;color:#4f686f">${escape(copy.body)}</p>` : ""}${property?.address_line1 ? `<p style="font-size:13px;color:#7a8e94">${escape(property.address_line1)}</p>` : ""}${portalUrl ? `<a href="${escape(portalUrl)}" style="display:inline-block;background:${escape(color)};color:#fff;text-decoration:none;border-radius:11px;padding:14px 20px;font-weight:800">Open member portal</a><p style="font-size:12px;line-height:1.5;color:#91a0a5;margin:28px 0 0">You can manage email notifications from your member profile.</p>` : `<p style="font-size:13px;line-height:1.5;color:#7a8e94;margin:22px 0 0">Questions? Just reply to this email.</p>`}</div></div></body></html>`;
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: `${organization.name} <${fromAddress}>`,
          to: [member.email],
          reply_to: organization.support_email || undefined,
          subject: copy.subject,
          html,
        }),
      });
      const result = await response.json().catch(() => ({}));
      email = response.ok
        ? { sent: true, id: result.id }
        : { sent: false, error: result?.message || "Email provider rejected the message." };
    }
    return json({ ok: true, sms, email });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected notification error." }, 500);
  }
});
