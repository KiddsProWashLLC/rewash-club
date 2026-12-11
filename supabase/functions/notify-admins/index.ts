// Sends one admin notification to the company's staff by email, text and
// iPhone app push (see _shared/apns.ts).
// Called by a database trigger on public.admin_notifications (see
// supabase/migrations/20261208190000_admin_notifications.sql) with the
// x-rewash-cron-secret header. Deployed with --no-verify-jwt.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  adminClient,
  json,
  mainTwilioCreds,
  messagesPath,
  normalizePhone,
  twilioConfigured,
  twilioRequest,
} from "../_shared/messaging.ts";
import { orgTwilio } from "../_shared/twilio-accounts.ts";
import { apnsConfigured, sendPush } from "../_shared/apns.ts";

// Events the company hears about. Keep in sync with app/admin-notifications.ts.
const DEFAULT_ON_FOR = new Set(["owner", "admin"]);
// Chatty events: at most one email/text per member per 10 minutes.
const THROTTLED = new Set(["member_message", "sms_received"]);
// The agreement emails to the support address already exist in public-agreement.
const ALREADY_EMAILED_TO_SUPPORT = new Set([
  "agreement_accepted",
  "agreement_declined",
]);

const escape = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c]!,
  );

Deno.serve(async (req) => {
  try {
    const admin = adminClient();
    const supplied = req.headers.get("x-rewash-cron-secret") || "";
    const { data: secretRow } = await admin
      .from("internal_cron_secrets")
      .select("secret")
      .eq("key", "admin_notifications")
      .maybeSingle();
    if (!secretRow?.secret || supplied !== secretRow.secret)
      return json({ error: "Unauthorized." }, 401);

    const { notification_id } = await req.json().catch(() => ({}));
    const { data: n } = await admin
      .from("admin_notifications")
      .select("*")
      .eq("id", String(notification_id || ""))
      .maybeSingle();
    if (!n) return json({ error: "Notification not found." }, 404);
    if (n.delivered_at) return json({ skipped: "already_delivered" });

    const finish = async (values: Record<string, unknown>) => {
      const save = (v: Record<string, unknown>) =>
        admin
          .from("admin_notifications")
          .update({ ...v, delivered_at: new Date().toISOString() })
          .eq("id", n.id);
      const { error } = await save(values);
      // Before the push SQL (20261219100000) runs there is no push_status column.
      if (error && /push_status/.test(error.message)) {
        const { push_status: _skip, ...rest } = values;
        await save(rest);
      }
      return json({ id: n.id, ...values });
    };

    if (THROTTLED.has(n.event_type) && n.member_id) {
      const since = new Date(Date.parse(n.created_at) - 10 * 60_000).toISOString();
      const { count } = await admin
        .from("admin_notifications")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", n.organization_id)
        .eq("event_type", n.event_type)
        .eq("member_id", n.member_id)
        .neq("id", n.id)
        .gte("created_at", since)
        .lt("created_at", n.created_at)
        .not("delivered_at", "is", null)
        // Only alerts that actually went out start the 10 quiet minutes, so a
        // steady back-and-forth still alerts every 10 minutes.
        .or("email_status.is.null,email_status.neq.throttled");
      if ((count || 0) > 0)
        return finish({ email_status: "throttled", sms_status: "throttled", push_status: "throttled" });
    }

    const [{ data: org }, { data: team }, { data: contacts }, { data: prefs }] =
      await Promise.all([
        admin
          .from("organizations")
          .select("id,name,slug,primary_color,support_email")
          .eq("id", n.organization_id)
          .single(),
        admin
          .from("organization_users")
          .select("auth_user_id,role")
          .eq("organization_id", n.organization_id),
        admin
          .from("admin_notification_contacts")
          .select("*")
          .eq("organization_id", n.organization_id),
        admin
          .from("admin_notification_preferences")
          .select("*")
          .eq("organization_id", n.organization_id)
          .eq("event_type", n.event_type),
      ]);
    if (!org) return finish({ delivery_error: "Company not found." });

    const supportEmail = String(org.support_email || "").toLowerCase();
    const emails = new Set<string>();
    const phones = new Set<string>();
    const pushUsers = new Set<string>();
    for (const member of team || []) {
      const contact = (contacts || []).find(
        (c: any) => c.auth_user_id === member.auth_user_id,
      );
      const pref = (prefs || []).find(
        (p: any) => p.auth_user_id === member.auth_user_id,
      );
      const defaultOn = DEFAULT_ON_FOR.has(String(member.role));
      const wantsEmail = pref ? pref.email_enabled : defaultOn;
      const wantsSms = pref ? pref.sms_enabled : defaultOn;
      // Empty = not chosen yet (the App column came later): use the default.
      const wantsPush = pref && pref.push_enabled != null ? pref.push_enabled : defaultOn;
      if (wantsPush && member.auth_user_id) pushUsers.add(member.auth_user_id);
      if (wantsEmail) {
        let email = String(contact?.email || "").trim();
        if (!email) {
          const { data } = await admin.auth.admin.getUserById(member.auth_user_id);
          email = data?.user?.email || "";
        }
        if (email) emails.add(email.toLowerCase());
      }
      if (wantsSms) {
        const phone = normalizePhone(String(contact?.phone || ""));
        if (phone) phones.add(phone);
      }
    }
    // Nobody set up yet: the company's support address still hears about it.
    if (!(team || []).length && supportEmail) emails.add(supportEmail);
    if (ALREADY_EMAILED_TO_SUPPORT.has(n.event_type) && supportEmail)
      emails.delete(supportEmail);

    const appUrl = (Deno.env.get("ADMIN_APP_URL") || "https://app.rewashclub.com").replace(/\/$/, "");
    const errors: string[] = [];

    // Email
    let emailStatus = emails.size ? "pending" : "no_recipients";
    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (emails.size && !resendKey) emailStatus = "not_configured";
    else if (emails.size) {
      const configuredFrom =
        Deno.env.get("ADMIN_ALERT_EMAIL_FROM") ||
        Deno.env.get("REMINDER_EMAIL_FROM") ||
        Deno.env.get("VISIT_EMAIL_FROM") ||
        "ReWash Club <info@kiddsprowash.com>";
      const fromAddress = configuredFrom.match(/<([^>]+)>/)?.[1] || configuredFrom;
      const color = escape(org.primary_color || "#0B7F99");
      const html = `<!doctype html><html><body style="margin:0;background:#f4f6f8;font-family:Arial,sans-serif;color:#1d2a30"><table role="presentation" width="100%"><tr><td align="center" style="padding:28px 16px"><table role="presentation" width="100%" style="max-width:560px;background:#fff;border:1px solid #e1e6ea;border-radius:16px"><tr><td style="padding:26px"><div style="font-size:12px;font-weight:700;letter-spacing:.1em;color:${color};margin-bottom:8px">${escape(org.name).toUpperCase()} ALERT</div><h1 style="font-size:22px;line-height:1.3;margin:0 0 12px">${escape(n.title)}</h1>${n.body ? `<p style="font-size:15px;line-height:1.55;color:#4a5a61;white-space:pre-wrap;margin:0 0 18px">${escape(n.body)}</p>` : ""}<a href="${escape(appUrl)}/admin" style="display:inline-block;background:${color};color:#fff;text-decoration:none;border-radius:10px;padding:12px 18px;font-weight:700">Open admin</a><p style="font-size:12px;color:#8a979c;margin:22px 0 0">Change which alerts you get in Settings → Notifications.</p></td></tr></table></td></tr></table></body></html>`;
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: `${org.name} Alerts <${fromAddress}>`,
          to: [...emails],
          subject: n.title,
          html,
        }),
      });
      if (response.ok) emailStatus = "sent";
      else {
        emailStatus = "failed";
        const result = await response.json().catch(() => ({}));
        errors.push(`Email: ${result?.message || response.status}`);
      }
    }

    // Text
    let smsStatus = phones.size ? "pending" : "no_recipients";
    if (phones.size) {
      const [{ data: settings }] = await Promise.all([
        admin
          .from("organization_messaging_settings")
          .select("status,outbound_enabled,messaging_service_sid")
          .eq("organization_id", org.id)
          .maybeSingle(),
      ]);
      // The company's own number (in its own Twilio subaccount) when texting
      // is live and not paused; otherwise ReWash's platform alert number on
      // the main account.
      const companyTwilio =
        settings?.outbound_enabled && settings.status === "active" && settings.messaging_service_sid
          ? await orgTwilio(admin, org.id).catch(() => null)
          : null;
      const orgService = companyTwilio && !companyTwilio.paused ? settings!.messaging_service_sid : "";
      const creds = orgService ? companyTwilio!.creds : mainTwilioCreds();
      const service = orgService || Deno.env.get("ADMIN_ALERTS_MESSAGING_SERVICE_SID") || "";
      const fromNumber = Deno.env.get("ADMIN_ALERTS_FROM_NUMBER") || "";
      if (!twilioConfigured() || (!service && !fromNumber)) smsStatus = "not_configured";
      else {
        const text = `${org.name}: ${n.title}${n.body ? ` - ${String(n.body).slice(0, 120)}` : ""}\n${appUrl}/admin`;
        let sent = 0;
        for (const to of phones) {
          try {
            const params = new URLSearchParams({ To: to, Body: text });
            if (service) params.set("MessagingServiceSid", service);
            else params.set("From", fromNumber);
            await twilioRequest(messagesPath(creds), { method: "POST", body: params }, creds);
            sent++;
          } catch (error) {
            errors.push(`Text to ${to.slice(-4)}: ${(error as Error).message}`);
          }
        }
        smsStatus = sent === phones.size ? "sent" : sent ? "partial" : "failed";
      }
    }

    // iPhone app push
    let pushStatus = "no_recipients";
    if (pushUsers.size) {
      const { data: devices, error: deviceError } = await admin
        .from("push_devices")
        .select("token")
        .in("auth_user_id", [...pushUsers]);
      const tokens = [...new Set((devices || []).map((d: any) => String(d.token)))];
      if (deviceError) pushStatus = "not_set_up";
      else if (!tokens.length) pushStatus = "no_devices";
      else if (!apnsConfigured()) pushStatus = "not_configured";
      else {
        const results = await sendPush(tokens, {
          title: n.title,
          body: n.body ? String(n.body).slice(0, 180) : null,
          threadId: String(org.id),
          data: {
            notification_id: n.id,
            organization_id: org.id,
            section: n.section,
            member_id: n.member_id,
            event_type: n.event_type,
          },
        });
        const gone = results.filter((r) => r.gone).map((r) => r.token);
        if (gone.length) await admin.from("push_devices").delete().in("token", gone);
        const sent = results.filter((r) => r.ok).length;
        for (const r of results.filter((r) => !r.ok && !r.gone))
          errors.push(`Push: ${r.error}`);
        pushStatus = sent === results.length ? "sent" : sent ? "partial" : gone.length === results.length ? "no_devices" : "failed";
      }
    }

    return finish({
      email_status: emailStatus,
      sms_status: smsStatus,
      push_status: pushStatus,
      delivery_error: errors.join("; ") || null,
    });
  } catch (error) {
    console.error(error);
    return json({ error: (error as Error).message }, 500);
  }
});
