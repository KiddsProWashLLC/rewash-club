import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { crmLocked, LOCKED_MESSAGE } from "../_shared/crm-guard.ts";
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
const escape = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[character]!,
  );
const hash = async (token: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
    ),
  )
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const token = (req.headers.get("Authorization") || "").replace(
      "Bearer ",
      "",
    );
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const {
      data: { user },
      error: userError,
    } = await admin.auth.getUser(token);
    if (userError || !user || user.app_metadata?.role !== "admin")
      return json({ error: "Admin access required." }, 403);

    const body = await req.json();
    const agreementId = String(body.agreement_id || ""),
      origin = String(body.origin || "").replace(/\/$/, "");
    if (!agreementId) return json({ error: "Agreement is required." }, 400);
    const { data: agreement, error: agreementError } = await admin
      .from("service_agreements")
      .select(
        "id,title,member_id,recurring_amount,billing_frequency,members!inner(id,organization_id,first_name,last_name,email,phone,organizations!inner(name,slug,program_name,logo_url,primary_color,support_email))",
      )
      .eq("id", agreementId)
      .single();
    if (agreementError || !agreement)
      return json({ error: "Agreement could not be found." }, 404);

    let organizationId = String(user.app_metadata?.organization_id || "");
    if (!organizationId) {
      const { data: staff } = await admin
        .from("organization_users")
        .select("organization_id")
        .eq("auth_user_id", user.id)
        .limit(1)
        .maybeSingle();
      organizationId = staff?.organization_id || "";
    }
    const member: any = agreement.members,
      organization: any = member.organizations;
    if (!organizationId || member.organization_id !== organizationId)
      return json(
        { error: "You do not have access to this company agreement." },
        403,
      );
    if (await crmLocked(admin, organizationId, user)) return json({ error: LOCKED_MESSAGE }, 402);

    const appOrigin = origin || "https://app.rewashclub.com";
    const rawToken = `${crypto.randomUUID()}${crypto.randomUUID().replaceAll("-", "")}`;
    const tokenHash = await hash(rawToken);
    const tokenExpiresAt = new Date(
      Date.now() + 30 * 24 * 60 * 60 * 1000,
    ).toISOString();
    // Emailing needs Resend; check first so a send that can't happen doesn't
    // replace the link the customer already has.
    if (body.delivery !== "link" && !Deno.env.get("RESEND_API_KEY"))
      return json({ error: "Email delivery is not configured." }, 503);
    // The link the customer has now, put back if the email fails.
    const { data: before } = await admin
      .from("service_agreements")
      .select("public_token_hash,public_token_expires_at")
      .eq("id", agreement.id)
      .maybeSingle();
    const { data: tokenSaved, error: tokenError } = await admin.rpc(
      "care_set_agreement_public_token",
      {
        p_agreement_id: agreement.id,
        p_token_hash: tokenHash,
        p_expires_at: tokenExpiresAt,
      },
    );
    if (tokenError || !tokenSaved)
      return json(
        {
          error: `Secure agreement link could not be saved${tokenError?.message ? `: ${tokenError.message}` : "."}`,
        },
        502,
      );
    const secureAgreementUrl = `${appOrigin}/agreement?token=${encodeURIComponent(rawToken)}`;
    // "link" delivery only issues a fresh secure link for the admin to copy
    // and share themselves. Nothing is emailed or texted.
    if (body.delivery === "link") {
      await admin.from("service_agreement_events").insert({
        agreement_id: agreement.id,
        event_type: "link_created",
        actor_type: "admin",
        note: "Secure link copied by an admin. Earlier links no longer work.",
      });
      return json({ sent: false, url: secureAgreementUrl, expires_at: tokenExpiresAt });
    }
    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey)
      return json({ error: "Email delivery is not configured." }, 503);
    const cadence = String(agreement.billing_frequency || "monthly").replace(
      /_/g,
      " ",
    );
    const amount = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
    }).format(Number(agreement.recurring_amount || 0));
    const subject = `${organization.name}: your ${organization.program_name} agreement is ready`;
    const html = `<!doctype html><html><body style="margin:0;background:#f3f7f8;font-family:Arial,sans-serif;color:#163f49"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:34px 16px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:590px;background:#fff;border-radius:20px;overflow:hidden;border:1px solid #dce7e9"><tr><td style="height:8px;background:${escape(organization.primary_color || "#0797b4")}"></td></tr><tr><td style="padding:30px">${organization.logo_url ? `<img src="${escape(organization.logo_url)}" alt="${escape(organization.name)}" style="display:block;max-width:150px;max-height:76px;margin-bottom:24px">` : `<div style="font-size:19px;font-weight:800;margin-bottom:24px">${escape(organization.name)}</div>`}<div style="font-size:12px;font-weight:800;letter-spacing:.12em;color:${escape(organization.primary_color || "#0797b4")};margin-bottom:10px">AGREEMENT READY</div><h1 style="font-size:30px;line-height:1.15;margin:0 0 14px;color:#123e49">Review your service agreement</h1><p style="font-size:16px;line-height:1.6;color:#60777d;margin:0 0 22px">Hi ${escape(member.first_name)}, your ${escape(organization.program_name)} agreement is ready to review and accept. No account or login is required.</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f8f9;border-radius:14px;margin-bottom:24px"><tr><td style="padding:18px"><b style="display:block;font-size:15px;color:#244f59">${escape(agreement.title)}</b><span style="display:block;font-size:13px;color:#72868c;margin-top:6px">${escape(amount)} ${escape(cadence)}</span></td></tr></table><a href="${escape(secureAgreementUrl)}" style="display:inline-block;background:${escape(organization.primary_color || "#0797b4")};color:#fff;text-decoration:none;border-radius:11px;padding:14px 20px;font-size:14px;font-weight:800">Review &amp; accept agreement</a><p style="font-size:13px;line-height:1.55;color:#60777d;margin:18px 0 0">You can review every service, term, and price before accepting. The page also includes a PDF download option.</p><p style="font-size:12px;line-height:1.5;color:#91a0a5;margin:28px 0 0">This private agreement link expires in 30 days. No portal password is required until after acceptance.</p></td></tr></table></td></tr></table></body></html>`;
    const configuredFrom =
      Deno.env.get("AGREEMENT_EMAIL_FROM") ||
      Deno.env.get("VISIT_EMAIL_FROM") ||
      "ReWash Club <info@kiddsprowash.com>";
    const addressMatch = configuredFrom.match(/<([^>]+)>/);
    const fromAddress = addressMatch?.[1] || configuredFrom;
    const from = `${organization.name} <${fromAddress}>`;
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [member.email],
        reply_to: organization.support_email || undefined,
        subject,
        html,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const providerMessage =
        result?.message || "Email provider rejected the message.";
      // Nothing went out: the earlier link keeps working.
      if (before?.public_token_hash)
        await admin.rpc("care_set_agreement_public_token", {
          p_agreement_id: agreement.id,
          p_token_hash: before.public_token_hash,
          p_expires_at: before.public_token_expires_at,
        });
      await admin.from("service_agreement_events").insert({
        agreement_id: agreement.id,
        event_type: "email_failed",
        actor_type: "system",
        note: `Resend ${response.status}: ${providerMessage}`.slice(0, 1000),
      });
      console.error("Agreement email provider rejection", {
        agreement_id: agreement.id,
        recipient_domain: String(member.email).split("@")[1] || "unknown",
        status: response.status,
        provider_error: providerMessage,
      });
      return json(
        {
          error: providerMessage,
          provider_status: response.status,
        },
        502,
      );
    }
    const sms = await sendTransactionalSms(admin, organizationId, member, `${organization.name}: Hi ${member.first_name}, your ${organization.program_name} agreement is ready to review and accept: ${secureAgreementUrl} Reply STOP to opt out.`, `agreement:${agreement.id}`);
    return json({ sent: true, email_id: result.id, to: member.email, sms });
  } catch (error) {
    return json(
      {
        error:
          error instanceof Error ? error.message : "Unexpected email error.",
      },
      500,
    );
  }
});
