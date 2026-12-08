import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  authenticateAdmin,
  cors,
  json,
  sendTransactionalSms,
} from "../_shared/messaging.ts";
import { buildVisitChangeMessage } from "../_shared/visit-change-messages.mjs";

// Texts and emails a member when staff move a service to another visit or
// change a visit's date. Called by the admin app right after the change is
// saved; returns what happened on each channel so staff see why a text was
// skipped (no consent, texting not active, no phone).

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
    const kind = String(input.kind || "");
    const visitId = String(input.visit_id || "");
    if (!["service_moved", "visit_rescheduled"].includes(kind) || !visitId)
      return json({ error: "A visit and a supported change are required." }, 400);

    const { data: visit } = await admin
      .from("visits")
      .select(
        "id,title,scheduled_start,members!inner(id,organization_id,first_name,last_name,email,phone,notification_email,organizations!inner(name,slug,program_name,logo_url,primary_color,support_email)),properties(address_line1)",
      )
      .eq("id", visitId)
      .maybeSingle();
    if (!visit) return json({ error: "Visit could not be found." }, 404);
    const member: any = visit.members;
    const organization: any = member.organizations;
    if (member.organization_id !== organizationId)
      return json({ error: "You do not have access to this company visit." }, 403);

    let serviceName = String(input.service_name || "");
    let fromVisitTitle = String(input.from_visit_title || "");
    if (kind === "service_moved" && input.service_id) {
      const { data: service } = await admin
        .from("visit_services")
        .select("service_name,visit_id")
        .eq("id", String(input.service_id))
        .maybeSingle();
      if (service?.visit_id && service.visit_id !== visit.id)
        return json({ error: "That service is not on this visit." }, 400);
      serviceName = service?.service_name || serviceName;
    }
    if (kind === "service_moved" && input.from_visit_id) {
      const { data: from } = await admin
        .from("visits")
        .select("title,member_id")
        .eq("id", String(input.from_visit_id))
        .maybeSingle();
      if (from && from.member_id === member.id) fromVisitTitle = from.title;
    }

    const origin = String(input.origin || "https://app.rewashclub.com").replace(/\/$/, "");
    const portalUrl = `${origin}/portal/${organization.slug}`;
    const copy = buildVisitChangeMessage({
      kind: kind as "service_moved" | "visit_rescheduled",
      organizationName: organization.name,
      programName: organization.program_name,
      firstName: member.first_name,
      portalUrl,
      visitTitle: visit.title,
      visitStart: visit.scheduled_start,
      previousStart: input.previous_start || null,
      serviceName,
      fromVisitTitle,
      reason: String(input.reason || ""),
    });

    const stamp = kind === "service_moved"
      ? `service_moved:${input.service_id || serviceName}:${visit.id}`
      : `visit_rescheduled:${visit.id}:${visit.scheduled_start || "none"}`;

    let sms: unknown;
    try {
      sms = await sendTransactionalSms(admin, organizationId, member, copy.sms, stamp);
    } catch (error) {
      sms = { sent: false, error: error instanceof Error ? error.message : "Text could not be sent." };
    }

    let email: unknown;
    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (member.notification_email === false) email = { skipped: true, reason: "member_preference" };
    else if (!member.email) email = { skipped: true, reason: "missing_email" };
    else if (!resendKey) email = { skipped: true, reason: "email_not_configured" };
    else {
      const configuredFrom = Deno.env.get("VISIT_EMAIL_FROM") || "ReWash Club <info@kiddsprowash.com>";
      const fromAddress = configuredFrom.match(/<([^>]+)>/)?.[1] || configuredFrom;
      const color = organization.primary_color || "#087f95";
      const html = `<!doctype html><html><body style="margin:0;background:#f3f7f8;font-family:Arial,sans-serif;color:#163f49"><div style="max-width:590px;margin:34px auto;background:#fff;border:1px solid #dce7e9;border-radius:20px;overflow:hidden"><div style="height:8px;background:${escape(color)}"></div><div style="padding:30px">${organization.logo_url ? `<img src="${escape(organization.logo_url)}" alt="${escape(organization.name)}" style="display:block;max-width:150px;max-height:76px;margin-bottom:24px">` : `<div style="font-size:20px;font-weight:800;margin-bottom:24px">${escape(organization.name)}</div>`}<h1 style="font-size:26px;line-height:1.2;margin:0 0 14px">${escape(copy.headline)}</h1><p style="font-size:16px;line-height:1.6;color:#4f686f">${escape(copy.body)}</p><div style="background:#f3f8f9;border-radius:14px;padding:18px;margin:22px 0"><b style="display:block;font-size:16px">${escape(copy.detailTitle)}</b>${copy.detailWhen ? `<span style="display:block;font-size:14px;color:#657d84;margin-top:7px">${escape(copy.detailWhen)}</span>` : ""}<span style="display:block;font-size:13px;color:#7a8e94;margin-top:5px">${escape((visit as any).properties?.address_line1 || "Your property")}</span></div><a href="${escape(portalUrl)}" style="display:inline-block;background:${escape(color)};color:#fff;text-decoration:none;border-radius:11px;padding:14px 20px;font-weight:800">Open member portal</a></div></div></body></html>`;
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
