// Invites a technician (Settings > Team) to sign in at app.rewashclub.com.
//
// Called by a company owner/admin with { technician_id }. Creates or finds the
// technician's login by email, marks it role = technician (with NO
// organization_id, so none of the staff access rules apply to it), links it to
// the technicians row, and sends a set-password link by email and, when a
// mobile number is on file, by text.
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
import { findAuthUserByEmail } from "../_shared/find-auth-user.mjs";

const escape = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c]!,
  );

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  try {
    const admin = adminClient(),
      token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const {
      data: { user },
    } = await admin.auth.getUser(token);
    if (!user || user.app_metadata?.role !== "admin")
      return json({ error: "Admin access required." }, 403);

    const { technician_id } = await req.json().catch(() => ({}));
    const { data: tech } = await admin
      .from("technicians")
      .select("*")
      .eq("id", String(technician_id || ""))
      .maybeSingle();
    if (!tech) return json({ error: "Technician not found." }, 404);

    // Only an owner or admin of the technician's company (or the platform owner).
    const { data: membership } = await admin
      .from("organization_users")
      .select("role")
      .eq("organization_id", tech.organization_id)
      .eq("auth_user_id", user.id)
      .maybeSingle();
    const isPlatformOwner = user.app_metadata?.platform_role === "owner";
    if (!isPlatformOwner && !["owner", "admin"].includes(String(membership?.role || "")))
      return json({ error: "Only company owners and admins can invite technicians." }, 403);
    if (!tech.active)
      return json({ error: "Turn this technician back on before inviting them." }, 400);

    const email = String(tech.email || "").trim().toLowerCase();
    if (!email || !email.includes("@"))
      return json({ error: "Add the technician's email first. They sign in with it." }, 400);

    // Find or create the login.
    let authUser: any = tech.auth_user_id
      ? (await admin.auth.admin.getUserById(tech.auth_user_id)).data?.user
      : null;
    if (authUser && String(authUser.email || "").toLowerCase() !== email) authUser = null;
    if (!authUser) authUser = await findAuthUserByEmail(admin, email);
    if (authUser) {
      // Never turn a company admin or a member's portal login into a technician.
      const [{ data: staffRow }, { data: memberRow }, { data: otherTech }] = await Promise.all([
        admin.from("organization_users").select("organization_id").eq("auth_user_id", authUser.id).limit(1).maybeSingle(),
        admin.from("members").select("id").eq("auth_user_id", authUser.id).limit(1).maybeSingle(),
        admin.from("technicians").select("id").eq("auth_user_id", authUser.id).neq("id", tech.id).limit(1).maybeSingle(),
      ]);
      if (staffRow || authUser.app_metadata?.role === "admin" || authUser.app_metadata?.platform_role)
        return json({ error: "That email already has a company admin login. Use a different email for the technician login." }, 409);
      if (memberRow)
        return json({ error: "That email belongs to a member's portal login. Use a different email for the technician login." }, 409);
      if (otherTech)
        return json({ error: "That email is already a technician login on another team." }, 409);
    } else {
      const created = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        app_metadata: { role: "technician" },
        user_metadata: { full_name: tech.full_name },
      });
      if (created.error || !created.data.user)
        return json({ error: created.error?.message || "The login could not be created." }, 400);
      authUser = created.data.user;
    }
    // role = technician and no organization_id: the staff rules give it nothing.
    const { organization_id: _dropOrg, ...keep } = authUser.app_metadata || {};
    await admin.auth.admin.updateUserById(authUser.id, {
      app_metadata: { ...keep, role: "technician" },
    });
    const { error: linkRowError } = await admin
      .from("technicians")
      .update({ auth_user_id: authUser.id, invited_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", tech.id);
    if (linkRowError) return json({ error: linkRowError.message }, 400);

    const { data: org } = await admin
      .from("organizations")
      .select("id,name,primary_color")
      .eq("id", tech.organization_id)
      .single();
    const base = String(Deno.env.get("APP_BASE_URL") || "https://app.rewashclub.com").replace(/\/$/, "");
    const redirectTo = `${base}/set-password?admin=1`;
    const { data: link, error: linkError } = await admin.auth.admin.generateLink({
      type: "recovery",
      email,
      options: { redirectTo },
    });
    if (linkError || !link.properties?.hashed_token)
      return json({ error: linkError?.message || "The set-password link could not be created." }, 400);
    const setupLink = `${redirectTo}&token_hash=${encodeURIComponent(link.properties.hashed_token)}&type=recovery`;
    const company = org?.name || "Your company";
    const first = String(tech.full_name).split(/\s+/)[0];

    // Email
    let emailStatus = "not_configured";
    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (resendKey) {
      const configuredFrom =
        Deno.env.get("RESEND_FROM_EMAIL") ||
        Deno.env.get("VISIT_EMAIL_FROM") ||
        "ReWash Club <info@kiddsprowash.com>";
      const fromAddress = configuredFrom.match(/<([^>]+)>/)?.[1] || configuredFrom;
      const color = escape(org?.primary_color || "#0B7F99");
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: `${company} <${fromAddress}>`,
          to: [email],
          subject: `${company}: set up your technician login`,
          html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1d2a30"><h1 style="font-size:22px">Hi ${escape(first)},</h1><p>${escape(company)} added you as a technician. Create your password to see your jobs for the day, mark them on the way, started and done, and add photos.</p><p><a href="${escape(setupLink)}" style="display:inline-block;background:${color};color:#fff;text-decoration:none;padding:14px 22px;border-radius:10px;font-weight:700">Create my password</a></p><p>After that, sign in any time at <a href="${escape(base)}/admin">${escape(base.replace(/^https?:\/\//, ""))}/admin</a> with ${escape(email)}.</p><p style="color:#8a979c;font-size:12px">This setup link works once and expires. Ask the office to resend it if it stops working.</p></div>`,
        }),
      });
      emailStatus = response.ok ? "sent" : "failed";
    }

    // Text
    let smsStatus = "no_phone";
    const to = normalizePhone(String(tech.phone || ""));
    if (to) {
      const { data: settings } = await admin
        .from("organization_messaging_settings")
        .select("status,outbound_enabled,messaging_service_sid")
        .eq("organization_id", tech.organization_id)
        .maybeSingle();
      // Company number (its own Twilio subaccount) if live, else the platform number.
      const companyTwilio =
        settings?.outbound_enabled && settings.status === "active" && settings.messaging_service_sid
          ? await orgTwilio(admin, tech.organization_id).catch(() => null)
          : null;
      const orgService = companyTwilio && !companyTwilio.paused ? settings!.messaging_service_sid : "";
      const creds = orgService ? companyTwilio!.creds : mainTwilioCreds();
      const service = orgService || Deno.env.get("ADMIN_ALERTS_MESSAGING_SERVICE_SID") || "";
      const fromNumber = Deno.env.get("ADMIN_ALERTS_FROM_NUMBER") || "";
      if (!twilioConfigured() || (!service && !fromNumber)) smsStatus = "not_configured";
      else {
        try {
          const params = new URLSearchParams({
            To: to,
            Body: `${company}: Hi ${first}, you've been added as a technician. Create your password here: ${setupLink} Then sign in at ${base}/admin with ${email}.`,
          });
          if (service) params.set("MessagingServiceSid", service);
          else params.set("From", fromNumber);
          await twilioRequest(messagesPath(creds), { method: "POST", body: params }, creds);
          smsStatus = "sent";
        } catch {
          smsStatus = "failed";
        }
      }
    }
    if (emailStatus !== "sent" && smsStatus !== "sent")
      return json({ error: "The login is ready, but the invite could not be emailed or texted. Check email and text setup, then resend.", email: emailStatus, sms: smsStatus }, 502);
    return json({ ok: true, email: emailStatus, sms: smsStatus });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected error." }, 500);
  }
});
