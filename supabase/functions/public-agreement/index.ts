import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { recordMarketingOptIn } from "../_shared/marketing-consent.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { sendTransactionalSms } from "../_shared/messaging.ts";
import { findAuthUserByEmail } from "../_shared/find-auth-user.mjs";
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
const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[c]!,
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
    const body = await req.json(),
      token = String(body.token || "");
    if (token.length < 32)
      return json({ error: "This agreement link is invalid." }, 400);
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const tokenHash = await hash(token);
    const { data: a, error } = await admin
      .from("service_agreements")
      .select(
        "id,title,status,terms,terms_version,starts_on,expires_on,setup_amount,recurring_amount,annual_recurring_value,billing_frequency,service_schedule,included_benefits,accepted_at,accepted_by_name,public_token_expires_at,public_token_used_at,members!inner(id,auth_user_id,first_name,last_name,email,phone,organization_id,properties(address_line1,city,state,postal_code),organizations!inner(name,slug,program_name,logo_url,primary_color,accent_color,support_email))",
      )
      .eq("public_token_hash", tokenHash)
      .maybeSingle();
    if (error || !a)
      return json(
        { error: "This agreement link is invalid or has been replaced." },
        404,
      );
    if (
      a.public_token_expires_at &&
      new Date(a.public_token_expires_at) < new Date()
    )
      return json(
        {
          error:
            "This agreement link has expired. Please ask the company to resend it.",
        },
        410,
      );
    const member: any = a.members,
      organization: any = member.organizations,
      property = member.properties?.[0] || null;
    if (body.action === "decline") {
      if (!["sent", "viewed"].includes(a.status))
        return json(
          { error: "This agreement can no longer be declined." },
          409,
        );
      const declinedAt = new Date().toISOString();
      const { error: declineError } = await admin
        .from("service_agreements")
        .update({ status: "declined", updated_at: declinedAt })
        .eq("id", a.id)
        .in("status", ["sent", "viewed"]);
      if (declineError)
        return json({ error: "The agreement could not be declined." }, 400);
      const reason = String(body.reason || "").trim().slice(0, 1000);
      await admin.from("service_agreement_events").insert({
        agreement_id: a.id,
        event_type: "declined",
        actor_type: "member",
        note: reason || "Declined from the agreement link.",
      });
      const resendKey = Deno.env.get("RESEND_API_KEY");
      if (resendKey && organization.support_email) {
        const configured =
          Deno.env.get("AGREEMENT_EMAIL_FROM") ||
          Deno.env.get("VISIT_EMAIL_FROM") ||
          "ReWash Club <info@kiddsprowash.com>";
        const address = configured.match(/<([^>]+)>/)?.[1] || configured;
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${resendKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: `${organization.name} <${address}>`,
            to: [organization.support_email],
            reply_to: member.email,
            subject: `${member.first_name} ${member.last_name} declined their agreement`,
            html: `<div style="font-family:Arial,sans-serif"><h2>Agreement declined</h2><p>${esc(member.first_name)} ${esc(member.last_name)} declined ${esc(a.title)}.</p>${reason ? `<p>Their note: ${esc(reason)}</p>` : ""}</div>`,
          }),
        }).catch((emailError) =>
          console.error("Decline notice failed", emailError),
        );
      }
      return json({ declined: true });
    }
    if (body.action !== "accept") {
      if (a.status === "sent")
        await admin
          .from("service_agreements")
          .update({ status: "viewed", viewed_at: new Date().toISOString() })
          .eq("id", a.id);
      return json({
        agreement: {
          id: a.id,
          title: a.title,
          status: a.status,
          terms: a.terms,
          terms_version: a.terms_version,
          starts_on: a.starts_on,
          expires_on: a.expires_on,
          setup_amount: a.setup_amount,
          recurring_amount: a.recurring_amount,
          annual_recurring_value: a.annual_recurring_value,
          billing_frequency: a.billing_frequency,
          service_schedule: a.service_schedule,
          included_benefits: a.included_benefits,
          accepted_at: a.accepted_at,
          accepted_by_name: a.accepted_by_name,
        },
        member: {
          first_name: member.first_name,
          last_name: member.last_name,
          email: member.email,
          phone: member.phone,
        },
        property,
        organization: {
          name: organization.name,
          slug: organization.slug,
          program_name: organization.program_name,
          logo_url: organization.logo_url,
          primary_color: organization.primary_color,
          accent_color: organization.accent_color,
          support_email: organization.support_email,
        },
      });
    }
    if (!["sent", "viewed"].includes(a.status))
      return json(
        {
          error:
            a.status === "accepted"
              ? "This agreement has already been accepted."
              : "This agreement is no longer available for acceptance.",
        },
        409,
      );
    const name = String(body.name || "").trim();
    let authUserId = member.auth_user_id as string | null;
    if (!authUserId) {
      const existing = await findAuthUserByEmail(admin, member.email);
      if (existing) authUserId = existing.id;
      else {
        const password = crypto.randomUUID() + crypto.randomUUID();
        const { data: created, error: createError } =
          await admin.auth.admin.createUser({
            email: member.email,
            email_confirm: true,
            password,
            app_metadata: {
              role: "member",
              organization_id: member.organization_id,
            },
          });
        if (createError || !created.user)
          return json(
            {
              error: `Portal account could not be prepared: ${createError?.message || "Unknown error"}`,
            },
            502,
          );
        authUserId = created.user.id;
      }
    }
    const { data: accepted, error: acceptError } = await admin.rpc(
      "care_accept_public_agreement",
      {
        p_agreement_id: a.id,
        p_auth_user_id: authUserId,
        p_name: name,
        p_sms_opt_in: Boolean(body.sms_opt_in),
        p_mobile_phone: body.mobile_phone || null,
      },
    );
    if (acceptError || !accepted)
      return json(
        { error: acceptError?.message || "Agreement could not be accepted." },
        400,
      );
    const origin = String(
      Deno.env.get("APP_BASE_URL") || "https://app.rewashclub.com",
    ).replace(/\/$/, "");
    const setupUrl = `${origin}/set-password?portal=${encodeURIComponent(organization.slug)}`;
    const { data: link, error: linkError } =
      await admin.auth.admin.generateLink({
        type: "recovery",
        email: member.email,
        options: { redirectTo: setupUrl },
      });
    if (linkError || !link?.properties?.hashed_token)
      return json({
        accepted: true,
        warning:
          "Agreement accepted, but the password setup email could not be prepared.",
      });
    const passwordSetupLink = `${setupUrl}&token_hash=${encodeURIComponent(link.properties.hashed_token)}&type=recovery`;
    const { data: acceptedMember } = await admin
      .from("members")
      .select("id,phone,first_name,last_name,organization_id")
      .eq("id", member.id)
      .single();
    // Optional, unchecked boxes on the agreement: occasional deals by text / email.
    if (acceptedMember)
      await recordMarketingOptIn(admin, { ...acceptedMember, email: member.email }, member.organization_id, {
        sms: body.marketing_sms_opt_in === true,
        email: body.marketing_email_opt_in === true,
        source: "agreement_web_form",
        note: `Ticked the optional deals box when ${name} accepted agreement "${a.title}".`,
      });
    let sms: unknown = { skipped: true, reason: "member_not_found" };
    if (acceptedMember) {
      try {
        sms = await sendTransactionalSms(
          admin,
          member.organization_id,
          acceptedMember,
          `${organization.name}: Hi ${member.first_name}, your agreement is accepted. Set up your ${organization.program_name} account password here: ${passwordSetupLink} After setup, sign in at ${origin}/portal/${organization.slug}. Reply STOP to opt out.`,
          `agreement_account_setup:${a.id}`,
        );
      } catch (smsError) {
        console.error("Agreement account setup SMS failed", smsError);
        sms = { skipped: true, reason: "delivery_failed" };
      }
    }
    const resendKey = Deno.env.get("RESEND_API_KEY"),
      configuredFrom =
        Deno.env.get("AGREEMENT_EMAIL_FROM") ||
        Deno.env.get("VISIT_EMAIL_FROM") ||
        "ReWash Club <info@kiddsprowash.com>",
      senderAddress = configuredFrom.match(/<([^>]+)>/)?.[1] || configuredFrom,
      from = `${organization.name} <${senderAddress}>`;
    if (resendKey) {
      const memberHtml = `<div style="font-family:Arial,sans-serif;max-width:580px;margin:auto;color:#163f49"><div style="height:8px;background:${esc(organization.primary_color || "#0797b4")}"></div><div style="padding:30px;border:1px solid #dce7e9"><h1>Welcome to ${esc(organization.program_name)}</h1><p>Your agreement has been accepted. Create your password once, then use your email and password for future portal access.</p><a href="${esc(passwordSetupLink)}" style="display:inline-block;background:${esc(organization.primary_color || "#0797b4")};color:white;text-decoration:none;padding:14px 20px;border-radius:10px;font-weight:bold">Create my portal password</a><p style="color:#71868d;font-size:13px">This one-time setup link is for ${esc(member.email)}.</p></div></div>`;
      const sends = [
        fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${resendKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from,
            to: [member.email],
            reply_to: organization.support_email || undefined,
            subject: `Create your ${organization.program_name} portal password`,
            html: memberHtml,
          }),
        }),
      ];
      if (organization.support_email)
        sends.push(
          fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${resendKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              from,
              to: [organization.support_email],
              reply_to: member.email,
              subject: `${member.first_name} ${member.last_name} accepted their agreement`,
              html: `<div style="font-family:Arial,sans-serif"><h2>Agreement accepted</h2><p>${esc(member.first_name)} ${esc(member.last_name)} accepted ${esc(a.title)}. Their membership is active and password setup was sent.</p></div>`,
            }),
          }),
        );
      const results = await Promise.allSettled(sends);
      const memberSend = results[0];
      if (
        memberSend.status === "rejected" ||
        (memberSend.status === "fulfilled" && !memberSend.value.ok)
      ) {
        const detail =
          memberSend.status === "fulfilled"
            ? await memberSend.value.text()
            : String(memberSend.reason || "Unknown delivery error");
        return json({
          accepted: true,
          warning: `Agreement accepted, but password email failed: ${detail}`,
          portal_url: `${origin}/portal/${organization.slug}`,
          sms,
        });
      }
    }
    return json({
      accepted: true,
      portal_url: `${origin}/portal/${organization.slug}`,
      sms,
    });
  } catch (error) {
    return json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unexpected agreement error.",
      },
      500,
    );
  }
});
