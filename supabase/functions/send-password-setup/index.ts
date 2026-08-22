import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { sendTransactionalSms } from "../_shared/messaging.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!,
      serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(url, serviceKey),
      token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const {
      data: { user },
    } = await admin.auth.getUser(token);
    if (!user || user.app_metadata?.role !== "admin")
      return json({ error: "Admin access required." }, 403);
    const { member_id, origin } = await req.json();
    const organizationId = user.app_metadata?.organization_id;
    const { data: member } = await admin
      .from("members")
      .select(
        "id,email,phone,first_name,last_name,status,auth_user_id,organization_id,organizations(name,slug,program_name,logo_url,primary_color,support_email)",
      )
      .eq("id", member_id)
      .maybeSingle();
    if (!member || member.organization_id !== organizationId)
      return json({ error: "Member not found in this workspace." }, 404);
    if (member.status !== "active")
      return json(
        {
          error:
            "The agreement must be accepted before password setup can be sent.",
        },
        400,
      );
    let authUserId = member.auth_user_id;
    if (!authUserId) {
      const users = await admin.auth.admin.listUsers({
        page: 1,
        perPage: 1000,
      });
      let authUser = users.data.users.find(
        (item) => item.email?.toLowerCase() === member.email.toLowerCase(),
      );
      if (!authUser) {
        const created = await admin.auth.admin.createUser({
          email: member.email,
          email_confirm: true,
        });
        if (created.error || !created.data.user)
          return json(
            {
              error: created.error?.message || "Account could not be prepared.",
            },
            400,
          );
        authUser = created.data.user;
      }
      authUserId = authUser.id;
      await admin
        .from("members")
        .update({ auth_user_id: authUserId })
        .eq("id", member.id);
    }
    const org: any = Array.isArray(member.organizations)
      ? member.organizations[0]
      : member.organizations;
    const base = String(
      Deno.env.get("APP_BASE_URL") || "https://app.rewashclub.com",
    ).replace(/\/$/, "");
    const redirectTo = `${base}/set-password?portal=${encodeURIComponent(org.slug)}`;
    const { data: link, error: linkError } =
      await admin.auth.admin.generateLink({
        type: "recovery",
        email: member.email,
        options: { redirectTo },
      });
    if (linkError || !link.properties?.hashed_token)
      return json(
        {
          error:
            linkError?.message || "Password setup link could not be created.",
        },
        400,
      );
    const passwordSetupLink = `${redirectTo}&token_hash=${encodeURIComponent(link.properties.hashed_token)}&type=recovery`;
    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey)
      return json({ error: "Email delivery is not configured." }, 500);
    const color = org.primary_color || "#0797b4",
      configuredFrom =
        Deno.env.get("RESEND_FROM_EMAIL") ||
        Deno.env.get("VISIT_EMAIL_FROM") ||
        "ReWash Club <info@kiddsprowash.com>",
      senderAddress = configuredFrom.match(/<([^>]+)>/)?.[1] || configuredFrom,
      from = `${org.name} <${senderAddress}>`;
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [member.email],
        subject: `Create your ${org.program_name} portal password`,
        html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#12303a"><h1>Welcome, ${member.first_name}</h1><p>Your agreement is accepted and your ${org.program_name} portal is ready.</p><p><a href="${passwordSetupLink}" style="display:inline-block;background:${color};color:white;text-decoration:none;padding:15px 24px;border-radius:12px;font-weight:700">Create my password</a></p><p>This one-time setup link expires. After creating your password, sign in normally with your email and password.</p><p>${org.name}</p></div>`,
      }),
    });
    if (!response.ok)
      return json(
        { error: `Email provider error: ${await response.text()}` },
        502,
      );
    const sms = await sendTransactionalSms(admin, member.organization_id, member, `${org.name}: Hi ${member.first_name}, create or reset your ${org.program_name} portal password here: ${passwordSetupLink} After setup, sign in at ${base}/portal/${org.slug}. Reply STOP to opt out.`, `password_setup:${member.id}`);
    return json({ ok: true, sms });
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Unexpected error" },
      500,
    );
  }
});
