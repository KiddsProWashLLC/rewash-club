import "jsr:@supabase/functions-js/edge-runtime.d.ts";
// Campaigns add-on: text blasts, email campaigns and the one-time "Reply Y
// for deals" invitation. Company admins call it from the Campaigns screen;
// a job calls it every minute ({action:"tick"}) to send what is queued.
//
// Guardrails, all enforced here rather than in the browser:
//   * marketing texts only to customers who opted in to marketing, never to
//     anyone who replied STOP; emails only to subscribers, never after
//     unsubscribe
//   * text blasts are blocked until carriers approved marketing for the
//     company (see marketingRoute)
//   * company name first and "Reply STOP to opt out" last on every text, no
//     public link shorteners
//   * texts only between 8 AM and 9 PM in the company's time zone, a few a
//     minute; emails carry unsubscribe, terms and the business address
//   * texts (blasts and the Reply Y invitation) need the paid Text marketing
//     add-on and come out of its monthly texts, then prepaid packs; sending
//     pauses when they run out. Emails are free.
import { adminClient, authenticateAdmin, cors, json, messagesPath, normalizePhone, statusCallbackUrl } from "../_shared/messaging.ts";
import { orgTwilio } from "../_shared/twilio-accounts.ts";
import { textAddonState, useTexts } from "../_shared/text-addon-billing.ts";
import { addonLabel, canSendTexts } from "../_shared/text-addon.mjs";
import { twilioRequest } from "../_shared/messaging.ts";
import {
  DEFAULT_TIME_ZONE,
  buildMarketingEmail,
  compliantSms,
  emailEligibility,
  estimateSend,
  inSendingWindow,
  marketingRoute,
  messageProblems,
  nextRun,
  optInRequestEligibility,
  optInRequestText,
  personalize,
  routeLabel,
  smsEligibility,
  smsSegments,
} from "../_shared/marketing.mjs";

type Admin = ReturnType<typeof adminClient>;
const fail = (message: string, status = 400, code = "invalid") => json({ ok: false, error: { code, message } }, status);
const EMAILS_PER_TICK = 40;

async function context(admin: Admin, organizationId: string) {
  const [{ data: org }, { data: settings }, { data: messaging }, { data: registration }] = await Promise.all([
    admin.from("organizations").select("id,name,slug,support_email,support_phone,primary_color,logo_url").eq("id", organizationId).single(),
    admin.from("organization_marketing_settings").select("*").eq("organization_id", organizationId).maybeSingle(),
    admin.from("organization_messaging_settings").select("*").eq("organization_id", organizationId).maybeSingle(),
    admin.from("messaging_registrations").select("*").eq("organization_id", organizationId).maybeSingle(),
  ]);
  const address =
    settings?.business_address ||
    [messaging?.street_address, messaging?.city, [messaging?.region, messaging?.postal_code].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const addon = await textAddonState(admin, organizationId);
  return {
    org,
    addon,
    settings: settings || { enabled: false, time_zone: DEFAULT_TIME_ZONE, quiet_start: 8, quiet_end: 21, texts_per_minute: 20, business_address: null },
    messaging,
    registration,
    address,
    company: messaging?.legal_business_name || org?.name || "Your service company",
    route: marketingRoute(registration, messaging),
  };
}

/** Everyone in the company that fits the audience, with their consent row. */
async function audienceRows(admin: Admin, organizationId: string, audience: string) {
  const members: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from("members")
      .select("id,first_name,last_name,phone,email,status")
      .eq("organization_id", organizationId)
      .range(from, from + 999);
    if (error) throw error;
    members.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  let keep = members;
  if (audience !== "everyone") {
    const { data: plans } = await admin
      .from("service_agreements")
      .select("member_id,members!inner(organization_id)")
      .eq("members.organization_id", organizationId)
      .eq("status", "accepted");
    const onPlan = new Set((plans || []).map((p: any) => p.member_id));
    // "Members" means people on an active plan: not paused or cancelled ones.
    keep = members.filter((m: any) =>
      audience === "members" ? onPlan.has(m.id) && !["cancelled", "paused"].includes(m.status) : !onPlan.has(m.id),
    );
  }
  const prefs = new Map<string, any>();
  const ids = keep.map((m) => m.id);
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await admin.from("customer_communication_preferences").select("*").in("member_id", ids.slice(i, i + 300));
    for (const p of data || []) prefs.set(p.member_id, p);
  }
  // One person can be in the system twice with the same phone or email: send once.
  return keep.map((m) => ({ ...m, pref: prefs.get(m.id) || null }));
}

function check(campaign: any, row: any) {
  if (campaign.kind === "opt_in_request") return optInRequestEligibility(row.pref, row.phone);
  return campaign.channel === "sms" ? smsEligibility(row.pref, row.phone) : emailEligibility(row.pref, row.email);
}

function plan(campaign: any, rows: any[]) {
  const seen = new Set<string>();
  return rows.map((row) => {
    const result = check(campaign, row);
    const destination = campaign.channel === "sms" ? normalizePhone(row.phone || "") : String(row.email || "").trim().toLowerCase();
    if (result.ok && destination && seen.has(destination)) return { row, destination, ok: false, reason: "duplicate" };
    if (result.ok) seen.add(destination);
    return { row, destination, ok: result.ok, reason: result.reason };
  });
}

function summarize(planned: ReturnType<typeof plan>) {
  const skipped: Record<string, number> = {};
  for (const p of planned) if (!p.ok) skipped[p.reason] = (skipped[p.reason] || 0) + 1;
  return { eligible: planned.filter((p) => p.ok).length, skipped };
}

function sampleText(campaign: any, company: string) {
  if (campaign.kind === "opt_in_request") return optInRequestText(company);
  return compliantSms(personalize(campaign.sms_body, { first_name: "Alexandra", last_name: "Smith", company }), company);
}

/** Fill the recipient list when a campaign starts (consent is read at that moment). */
async function materialize(admin: Admin, campaign: any) {
  const ctx = await context(admin, campaign.organization_id);
  const planned = plan(campaign, await audienceRows(admin, campaign.organization_id, campaign.audience));
  const rows = planned.map((p) => ({
    campaign_id: campaign.id,
    organization_id: campaign.organization_id,
    member_id: p.row.id,
    destination: p.destination || null,
    status: p.ok ? "queued" : "skipped",
    skip_reason: p.ok ? null : p.reason,
  }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from("marketing_campaign_recipients").upsert(rows.slice(i, i + 500), { onConflict: "campaign_id,member_id", ignoreDuplicates: true });
    if (error) throw error;
  }
  const eligible = rows.filter((r) => r.status === "queued").length;
  const estimate = campaign.channel === "sms" ? estimateSend(eligible, sampleText(campaign, ctx.company)).cost : 0;
  await admin
    .from("marketing_campaigns")
    .update({
      status: "sending",
      started_at: new Date().toISOString(),
      recipient_count: eligible,
      skipped_count: rows.length - eligible,
      estimated_cost: estimate,
      updated_at: new Date().toISOString(),
    })
    .eq("id", campaign.id);
  // A repeating campaign books its next run as soon as this one starts.
  const next = campaign.repeat !== "none" ? nextRun(campaign.scheduled_at || new Date().toISOString(), campaign.repeat, ctx.settings.time_zone || DEFAULT_TIME_ZONE) : null;
  if (next) {
    const { id: _id, created_at: _c, started_at: _s, finished_at: _f, ...copy } = campaign;
    await admin.from("marketing_campaigns").insert({
      ...copy,
      status: "scheduled",
      scheduled_at: next,
      recipient_count: 0,
      sent_count: 0,
      failed_count: 0,
      skipped_count: 0,
      estimated_cost: null,
      last_error: null,
      updated_at: new Date().toISOString(),
    });
    await admin.from("marketing_campaigns").update({ repeat: "none" }).eq("id", campaign.id);
  }
}

async function finishIfDone(admin: Admin, campaignId: string) {
  const counts: Record<string, number> = {};
  for (const status of ["queued", "sending", "sent", "failed"]) {
    const { count } = await admin
      .from("marketing_campaign_recipients")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaignId)
      .eq("status", status);
    counts[status] = count || 0;
  }
  const done = !counts.queued && !counts.sending;
  await admin
    .from("marketing_campaigns")
    .update({
      sent_count: counts.sent,
      failed_count: counts.failed,
      ...(done ? { status: "sent", finished_at: new Date().toISOString() } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", campaignId)
    .eq("status", "sending");
}

/** Send the next few queued messages of one campaign. */
async function processCampaign(admin: Admin, campaign: any) {
  const ctx = await context(admin, campaign.organization_id);
  const halt = async (message: string) =>
    admin.from("marketing_campaigns").update({ last_error: message, updated_at: new Date().toISOString() }).eq("id", campaign.id);
  const isText = campaign.channel === "sms";
  let serviceSid = "";
  let twilio: Awaited<ReturnType<typeof orgTwilio>> | null = null;
  let fromNumber = "";
  if (isText) {
    if (!inSendingWindow(new Date(), ctx.settings.time_zone || DEFAULT_TIME_ZONE, { start: ctx.settings.quiet_start ?? 8, end: ctx.settings.quiet_end ?? 21 }))
      return halt("Waiting for 8 AM: texts only go out between 8 AM and 9 PM.");
    if (campaign.kind === "opt_in_request") {
      // The invitation is a service-side message to customers who already
      // agreed to texts, so it uses the company's main number.
      if (!ctx.messaging?.outbound_enabled || ctx.messaging?.status !== "active" || !ctx.messaging?.messaging_service_sid)
        return halt("Texting isn't live yet.");
      serviceSid = ctx.messaging.messaging_service_sid;
    } else {
      if (ctx.route.route === "none") return halt(routeLabel(ctx.route.reason));
      serviceSid = ctx.route.serviceSid;
    }
    if (!ctx.addon.unlocked) return halt(ctx.addon.label || addonLabel("addon_needed"));
    twilio = await orgTwilio(admin, campaign.organization_id);
    if (twilio.paused || twilio.mode === "closed") return halt("Texting is paused for this company.");
    // One number per company: deals go out from the same number as service texts.
    const { data: number } = await admin
      .from("organization_phone_numbers")
      .select("phone_number")
      .eq("organization_id", campaign.organization_id)
      .eq("status", "active")
      .eq("is_primary", true)
      .limit(1)
      .maybeSingle();
    fromNumber = number?.phone_number || "";
  } else {
    if (!Deno.env.get("RESEND_API_KEY")) return halt("Email sending isn't set up (no Resend key).");
    if (!ctx.address) return halt("Add your business mailing address in Campaigns > Settings. The law requires it in marketing emails.");
  }

  const limit = isText ? Math.max(1, Math.min(60, Number(ctx.settings.texts_per_minute || 20))) : EMAILS_PER_TICK;
  const { data: next } = await admin
    .from("marketing_campaign_recipients")
    .select("id")
    .eq("campaign_id", campaign.id)
    .eq("status", "queued")
    .order("created_at")
    .limit(limit);
  const ids = (next || []).map((r: any) => r.id);
  if (!ids.length) return finishIfDone(admin, campaign.id);
  // Claim them so an overlapping run can't send the same ones.
  const { data: claimed } = await admin
    .from("marketing_campaign_recipients")
    .update({ status: "sending" })
    .in("id", ids)
    .eq("status", "queued")
    .select("id,member_id,destination");
  const memberIds = (claimed || []).map((r: any) => r.member_id).filter(Boolean);
  const [{ data: members }, { data: prefs }] = await Promise.all([
    admin.from("members").select("id,first_name,last_name,phone,email").in("id", memberIds),
    admin.from("customer_communication_preferences").select("*").in("member_id", memberIds),
  ]);
  const memberById = new Map((members || []).map((m: any) => [m.id, m]));
  const prefById = new Map((prefs || []).map((p: any) => [p.member_id, p]));
  const resendKey = Deno.env.get("RESEND_API_KEY") || "";
  const configuredFrom = Deno.env.get("MARKETING_EMAIL_FROM") || Deno.env.get("VISIT_EMAIL_FROM") || "ReWash Club <info@kiddsprowash.com>";
  const fromAddress = configuredFrom.match(/<([^>]+)>/)?.[1] || configuredFrom;
  const appBase = (Deno.env.get("APP_BASE_URL") || "https://app.rewashclub.com").replace(/\/$/, "");
  const fnBase = `${Deno.env.get("SUPABASE_URL")}/functions/v1`;

  const batch = claimed || [];
  for (let index = 0; index < batch.length; index++) {
    const recipient = batch[index];
    const member: any = memberById.get(recipient.member_id);
    const pref: any = prefById.get(recipient.member_id) || null;
    const mark = (patch: Record<string, unknown>) => admin.from("marketing_campaign_recipients").update(patch).eq("id", recipient.id);
    // Consent is checked again right before sending: a STOP or unsubscribe
    // since the campaign started always wins.
    const still = member ? check(campaign, { ...member, pref }) : { ok: false, reason: "removed" };
    if (!still.ok) {
      await mark({ status: "skipped", skip_reason: still.reason });
      continue;
    }
    let taken = 0;
    let handedOff = false;
    try {
      if (isText && twilio) {
        const to = normalizePhone(member.phone || "");
        const text =
          campaign.kind === "opt_in_request"
            ? optInRequestText(ctx.company)
            : compliantSms(personalize(campaign.sms_body, { ...member, company: ctx.company }), ctx.company);
        // Each text comes out of the add-on's monthly texts, then packs.
        const segments = smsSegments(text);
        const take = await useTexts(admin, campaign.organization_id, segments);
        if (!take.ok) {
          // Put this one and the rest of the batch back; sending picks up
          // where it stopped once texts are added.
          const back = batch.slice(index).map((r: any) => r.id);
          await admin.from("marketing_campaign_recipients").update({ status: "queued" }).in("id", back).eq("status", "sending");
          await halt(addonLabel(take.reason === "out_of_texts" ? "out_of_texts" : ctx.addon.reason === "none" ? "addon_needed" : ctx.addon.reason));
          return finishIfDone(admin, campaign.id);
        }
        taken = segments;
        const provider = await twilioRequest(
          messagesPath(twilio.creds),
          { method: "POST", body: new URLSearchParams({ To: to, MessagingServiceSid: serviceSid, Body: text, StatusCallback: statusCallbackUrl() }) },
          twilio.creds,
        );
        handedOff = true;
        await mark({ status: "sent", sent_at: new Date().toISOString(), provider_message_id: provider.sid });
        // Show it in the Inbox thread so replies have context.
        const name = `${member.first_name || ""} ${member.last_name || ""}`.trim() || to;
        const { data: conversation } = await admin
          .from("conversations")
          .upsert(
            { organization_id: campaign.organization_id, member_id: member.id, channel: "sms", normalized_phone: to, contact_name: name, status: "open", updated_at: new Date().toISOString() },
            { onConflict: "organization_id,channel,normalized_phone" },
          )
          .select("id")
          .single();
        await admin.from("messages").insert({
          organization_id: campaign.organization_id,
          conversation_id: conversation?.id || null,
          member_id: member.id,
          sender_type: "staff",
          body: text,
          channel: "sms",
          direction: "outbound",
          message_type: "automated",
          from_phone: fromNumber || null,
          to_phone: to,
          provider: "twilio",
          provider_message_sid: provider.sid,
          provider_status: provider.status || "queued",
          is_automated: true,
          automation_key: `campaign:${campaign.id}`,
          segment_count: smsSegments(text),
          sent_at: new Date().toISOString(),
        });
        if (campaign.kind === "opt_in_request")
          await admin.from("customer_communication_preferences").upsert(
            {
              member_id: member.id,
              organization_id: campaign.organization_id,
              normalized_phone: to,
              marketing_sms_status: "pending",
              marketing_sms_requested_at: new Date().toISOString(),
              marketing_sms_source: "sms_invitation",
              updated_at: new Date().toISOString(),
            },
            { onConflict: "member_id" },
          );
      } else {
        let token = pref?.email_unsubscribe_token;
        if (!token) {
          // Email is opt-out, so people with no preferences row get deals
          // emails too. Make their row so the unsubscribe link has a token.
          await admin
            .from("customer_communication_preferences")
            .upsert({ member_id: member.id, organization_id: campaign.organization_id }, { onConflict: "member_id", ignoreDuplicates: true });
          const { data: fresh } = await admin
            .from("customer_communication_preferences")
            .select("email_unsubscribe_token,marketing_email_status")
            .eq("member_id", member.id)
            .maybeSingle();
          token = fresh?.email_unsubscribe_token;
          if (fresh?.marketing_email_status === "unsubscribed") throw new Error("Unsubscribed before this email went out.");
        }
        if (!token) throw new Error("No unsubscribe link could be made for this person, so the email was not sent.");
        const unsubscribeUrl = `${appBase}/unsubscribe?t=${token}`;
        const slug = ctx.org?.slug || "";
        const email = buildMarketingEmail({
          company: ctx.company,
          address: ctx.address,
          subject: personalize(campaign.email_subject, { ...member, company: ctx.company }),
          body: personalize(campaign.email_body, { ...member, company: ctx.company }),
          unsubscribeUrl,
          termsUrl: slug ? `https://rewashclub.com/legal/${slug}/sms-terms` : "",
          privacyUrl: slug ? `https://rewashclub.com/legal/${slug}/privacy` : "",
          color: ctx.org?.primary_color,
          logoUrl: ctx.org?.logo_url,
        });
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: `${ctx.org?.name || ctx.company} <${fromAddress}>`,
            to: [member.email],
            reply_to: ctx.org?.support_email || undefined,
            subject: email.subject,
            html: email.html,
            text: email.text,
            headers: {
              "List-Unsubscribe": `<${fnBase}/marketing-public?t=${token}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
          }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result?.message || `Email service error ${response.status}`);
        await mark({ status: "sent", sent_at: new Date().toISOString(), provider_message_id: result?.id || null });
      }
    } catch (error) {
      await mark({ status: "failed", error: error instanceof Error ? error.message.slice(0, 500) : "Send failed" });
      // A text Twilio refused isn't charged to the company's texts.
      if (taken && !handedOff)
        await useTexts(admin, campaign.organization_id, -taken).catch(() => null);
    }
  }
  await admin.from("marketing_campaigns").update({ last_error: null }).eq("id", campaign.id);
  return finishIfDone(admin, campaign.id);
}

async function tick(admin: Admin, onlyCampaign?: string) {
  const now = new Date().toISOString();
  let due = admin.from("marketing_campaigns").select("*").eq("status", "scheduled").lte("scheduled_at", now).limit(20);
  if (onlyCampaign) due = due.eq("id", onlyCampaign);
  const { data: starting } = await due;
  for (const campaign of starting || []) {
    try {
      await materialize(admin, campaign);
    } catch (error) {
      await admin
        .from("marketing_campaigns")
        .update({ status: "failed", last_error: error instanceof Error ? error.message : "Could not start", updated_at: now })
        .eq("id", campaign.id);
    }
  }
  let sendingQuery = admin.from("marketing_campaigns").select("*").eq("status", "sending").order("started_at").limit(50);
  if (onlyCampaign) sendingQuery = sendingQuery.eq("id", onlyCampaign);
  const { data: sending } = await sendingQuery;
  // One campaign per company per run keeps each company within its pace.
  const seen = new Set<string>();
  for (const campaign of sending || []) {
    if (seen.has(campaign.organization_id)) continue;
    seen.add(campaign.organization_id);
    try {
      await processCampaign(admin, campaign);
    } catch (error) {
      console.error("campaign", campaign.id, error);
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const cronSecret = req.headers.get("x-rewash-cron-secret");
    if (cronSecret) {
      const admin = adminClient();
      const { data: row } = await admin.from("internal_cron_secrets").select("secret").eq("key", "marketing_campaigns").maybeSingle();
      if (!row?.secret || row.secret !== cronSecret) return json({ error: "Unauthorized." }, 401);
      await tick(admin);
      return json({ ok: true });
    }

    const auth = await authenticateAdmin(req, true);
    if ("error" in auth) return auth.error;
    const { admin, user, organizationId } = auth;
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
    const ctx = await context(admin, organizationId);
    const audit = (event_type: string, metadata: Record<string, unknown>, target_id?: string) =>
      admin.from("messaging_audit_events").insert({
        organization_id: organizationId,
        actor_auth_user_id: user.id,
        event_type,
        target_type: "marketing",
        target_id: target_id || null,
        metadata,
      });

    if (action === "overview") {
      const rows = await audienceRows(admin, organizationId, "everyone");
      const count = (fn: (r: any) => boolean) => rows.filter(fn).length;
      return json({
        ok: true,
        settings: ctx.settings,
        address: ctx.address,
        company: ctx.company,
        route: { ...ctx.route, label: routeLabel(ctx.route.reason) },
        texting_live: Boolean(ctx.messaging?.outbound_enabled && ctx.messaging?.status === "active"),
        text_addon: (({ row: _row, ...state }) => state)(ctx.addon),
        registration: ctx.registration
          ? {
              marketing_included: ctx.registration.marketing_included,
              marketing_campaign_status: ctx.registration.marketing_campaign_status,
              marketing_switched_at: ctx.registration.marketing_switched_at || null,
              marketing_rejection_reason: ctx.registration.marketing_rejection_reason,
              campaign_status: ctx.registration.campaign_status,
            }
          : null,
        counts: {
          customers: rows.length,
          sms_opted_in: count((r) => smsEligibility(r.pref, r.phone).ok),
          // Each person is counted once: someone who texted STOP is only "opted out".
          sms_pending: count((r) => r.pref?.marketing_sms_status === "pending" && r.pref?.sms_consent_status !== "opted_out"),
          sms_can_ask: count((r) => optInRequestEligibility(r.pref, r.phone).ok),
          sms_opted_out: count((r) => r.pref?.marketing_sms_status === "opted_out" || r.pref?.sms_consent_status === "opted_out"),
          email_subscribed: count((r) => emailEligibility(r.pref, r.email).ok),
          email_unsubscribed: count((r) => r.pref?.marketing_email_status === "unsubscribed"),
          email_can_add: count((r) => !r.pref || (r.pref.marketing_email_status || "not_subscribed") === "not_subscribed"),
        },
      });
    }

    if (action === "save_settings") {
      const patch: Record<string, unknown> = { organization_id: organizationId, updated_at: new Date().toISOString() };
      if (typeof body.enabled === "boolean") {
        patch.enabled = body.enabled;
        if (body.enabled && !ctx.settings.enabled) patch.enabled_at = new Date().toISOString();
      }
      if (typeof body.business_address === "string") patch.business_address = body.business_address.trim().slice(0, 300) || null;
      if (typeof body.time_zone === "string" && /^[A-Za-z_]+\/[A-Za-z_]+$/.test(body.time_zone)) patch.time_zone = body.time_zone;
      const { data, error } = await admin.from("organization_marketing_settings").upsert(patch).select().single();
      if (error) return fail(error.message.includes("does not exist") ? "Run the marketing campaigns SQL file in Supabase first." : error.message, 409, "sql_needed");
      if ("enabled" in patch) await audit(patch.enabled ? "marketing_addon_on" : "marketing_addon_off", {});
      return json({ ok: true, settings: data });
    }

    if (!ctx.settings.enabled && !["set_consent"].includes(action))
      return fail("Turn on Campaigns first.", 409, "addon_off");

    if (action === "preview") {
      const campaign = {
        kind: body.kind === "opt_in_request" ? "opt_in_request" : "blast",
        channel: body.kind === "opt_in_request" ? "sms" : body.channel === "email" ? "email" : "sms",
        audience: ["members", "customers"].includes(body.audience) ? body.audience : "everyone",
        sms_body: String(body.sms_body || ""),
      };
      const planned = plan(campaign, await audienceRows(admin, organizationId, campaign.audience));
      const summary = summarize(planned);
      const sample = campaign.channel === "sms" ? sampleText(campaign, ctx.company) : "";
      const estimate = campaign.channel === "sms" ? estimateSend(summary.eligible, sample) : { count: summary.eligible, segments: 0, cost: 0 };
      const textsNeeded = campaign.channel === "sms" ? estimate.count * estimate.segments : 0;
      const room = campaign.channel === "sms" ? canSendTexts(ctx.addon.row, ctx.addon.exempt, textsNeeded) : { ok: true };
      return json({
        ok: true,
        ...summary,
        sample,
        ...estimate,
        texts_needed: textsNeeded,
        texts_left: ctx.addon.left,
        texts_unlimited: ctx.addon.unlimited,
        out_of_texts: room.ok ? "" : room.reason === "out_of_texts" ? addonLabel("out_of_texts", room) : "",
        blocked:
          campaign.channel !== "sms"
            ? ""
            : !ctx.addon.unlocked
              ? ctx.addon.label
              : campaign.kind === "blast" && ctx.route.route === "none"
                ? routeLabel(ctx.route.reason)
                : "",
      });
    }

    if (action === "save_campaign" || action === "send") {
      const channel = body.channel === "email" ? "email" : "sms";
      const fields = {
        name: String(body.name || "").trim().slice(0, 120) || (channel === "sms" ? "Text blast" : "Email campaign"),
        channel,
        audience: ["members", "customers"].includes(body.audience) ? body.audience : "everyone",
        sms_body: channel === "sms" ? String(body.sms_body || "").slice(0, 640) : null,
        email_subject: channel === "email" ? String(body.email_subject || "").slice(0, 200) : null,
        email_body: channel === "email" ? String(body.email_body || "").slice(0, 20000) : null,
        repeat: ["monthly", "yearly"].includes(body.repeat) ? body.repeat : "none",
        updated_at: new Date().toISOString(),
      };
      let id = String(body.id || "");
      if (id) {
        const { data: existing } = await admin.from("marketing_campaigns").select("status").eq("id", id).eq("organization_id", organizationId).maybeSingle();
        if (!existing) return fail("Campaign not found.", 404);
        if (!["draft", "scheduled"].includes(existing.status)) return fail("This campaign already went out. Duplicate it to send again.", 409);
        const { error } = await admin.from("marketing_campaigns").update(fields).eq("id", id);
        if (error) throw error;
      } else {
        const { data, error } = await admin
          .from("marketing_campaigns")
          .insert({ ...fields, organization_id: organizationId, kind: "blast", created_by: user.id })
          .select("id")
          .single();
        if (error) throw error;
        id = data.id;
      }
      if (action === "save_campaign") {
        await admin.from("marketing_campaigns").update({ status: "draft", scheduled_at: null }).eq("id", id);
        return json({ ok: true, id });
      }
      const problems = messageProblems({ channel, smsBody: fields.sms_body || "", emailSubject: fields.email_subject || "", emailBody: fields.email_body || "" });
      if (problems.length) return fail(problems.join(" "), 400);
      if (channel === "sms" && !ctx.addon.unlocked) return fail(ctx.addon.label, 402, "addon_needed");
      if (channel === "sms" && ctx.route.route === "none") return fail(routeLabel(ctx.route.reason), 409, "marketing_not_approved");
      if (channel === "email" && !ctx.address) return fail("Add your business mailing address first. The law requires it in marketing emails.", 409, "address_needed");
      const when = body.scheduled_at ? new Date(body.scheduled_at) : new Date();
      if (Number.isNaN(when.getTime())) return fail("Pick a valid send time.");
      // Sending now: make sure there are enough texts first. (A scheduled one
      // is checked as it sends, since next month's texts may cover it.)
      if (channel === "sms" && when.getTime() <= Date.now() + 30000) {
        const eligible = summarize(plan({ kind: "blast", channel, sms_body: fields.sms_body }, await audienceRows(admin, organizationId, fields.audience))).eligible;
        const estimate = estimateSend(eligible, sampleText({ kind: "blast", sms_body: fields.sms_body }, ctx.company));
        const room = canSendTexts(ctx.addon.row, ctx.addon.exempt, estimate.count * estimate.segments);
        if (!room.ok) {
          await admin.from("marketing_campaigns").update({ status: "draft", scheduled_at: null }).eq("id", id);
          return fail(addonLabel(room.reason || "addon_needed", room), 402, room.reason || "addon_needed");
        }
      }
      const { error } = await admin
        .from("marketing_campaigns")
        .update({ status: "scheduled", scheduled_at: when.toISOString(), last_error: null })
        .eq("id", id);
      if (error) throw error;
      await audit("marketing_campaign_scheduled", { channel, audience: fields.audience, scheduled_at: when.toISOString() }, id);
      if (when.getTime() <= Date.now() + 30000) await tick(admin, id);
      const { data: campaign } = await admin.from("marketing_campaigns").select("*").eq("id", id).single();
      return json({ ok: true, id, campaign });
    }

    if (action === "ask_opt_in") {
      if (!ctx.addon.unlocked) return fail(ctx.addon.label, 402, "addon_needed");
      if (!ctx.messaging?.outbound_enabled || ctx.messaging?.status !== "active") return fail("Texting isn't live yet. Finish Settings > Communications first.", 409);
      {
        const invite = { kind: "opt_in_request", channel: "sms" };
        const eligible = summarize(plan(invite, await audienceRows(admin, organizationId, "everyone"))).eligible;
        const estimate = estimateSend(eligible, optInRequestText(ctx.company));
        const room = canSendTexts(ctx.addon.row, ctx.addon.exempt, estimate.count * estimate.segments);
        if (!room.ok) return fail(addonLabel(room.reason || "addon_needed", room), 402, room.reason || "addon_needed");
      }
      const { data: open } = await admin
        .from("marketing_campaigns")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("kind", "opt_in_request")
        .in("status", ["scheduled", "sending"])
        .limit(1);
      if (open?.length) return fail("An invitation is already going out.", 409);
      const { data, error } = await admin
        .from("marketing_campaigns")
        .insert({
          organization_id: organizationId,
          kind: "opt_in_request",
          name: "Deals invitation (Reply Y)",
          channel: "sms",
          audience: "everyone",
          sms_body: optInRequestText(ctx.company),
          status: "scheduled",
          scheduled_at: new Date().toISOString(),
          created_by: user.id,
        })
        .select("id")
        .single();
      if (error) throw error;
      await audit("marketing_opt_in_invitation", {}, data.id);
      await tick(admin, data.id);
      const { data: campaign } = await admin.from("marketing_campaigns").select("*").eq("id", data.id).single();
      return json({ ok: true, campaign });
    }

    if (action === "cancel") {
      const id = String(body.id || "");
      const { data } = await admin
        .from("marketing_campaigns")
        .update({ status: "canceled", updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("organization_id", organizationId)
        .in("status", ["scheduled", "sending", "draft"])
        .select("id")
        .maybeSingle();
      if (!data) return fail("This campaign can't be canceled now.", 409);
      await admin.from("marketing_campaign_recipients").update({ status: "skipped", skip_reason: "canceled" }).eq("campaign_id", id).eq("status", "queued");
      await audit("marketing_campaign_canceled", {}, id);
      return json({ ok: true });
    }

    if (action === "delete") {
      const { error } = await admin.from("marketing_campaigns").delete().eq("id", String(body.id || "")).eq("organization_id", organizationId).in("status", ["draft", "canceled"]);
      if (error) throw error;
      return json({ ok: true });
    }

    if (action === "set_consent") {
      // Staff mark customers in or out. Marking in needs the admin's
      // statement that written consent is on file, and never overrides a
      // customer who replied STOP or unsubscribed themselves.
      const channel = body.channel === "email" ? "email" : "sms";
      const value = body.value === "in" ? "in" : "out";
      const ids = (Array.isArray(body.member_ids) ? body.member_ids : []).map(String).slice(0, 5000);
      if (!ids.length) return fail("Pick at least one customer.");
      const attestation = String(body.attestation || "").trim();
      if (value === "in" && attestation.length < 10) return fail("Confirm you have their consent on file.");
      const { data: members } = await admin.from("members").select("id,phone,email").eq("organization_id", organizationId).in("id", ids);
      const { data: prefs } = await admin.from("customer_communication_preferences").select("*").in("member_id", ids);
      const prefById = new Map((prefs || []).map((p: any) => [p.member_id, p]));
      const now = new Date().toISOString();
      let changed = 0,
        refused = 0;
      const rows = [];
      for (const m of members || []) {
        const pref: any = prefById.get(m.id) || null;
        const base = { member_id: m.id, organization_id: organizationId, updated_at: now };
        if (channel === "sms") {
          if (value === "in") {
            const self = pref?.marketing_sms_status === "opted_out" && ["sms_keyword", "member_portal"].includes(pref?.marketing_sms_source);
            if (pref?.sms_consent_status === "opted_out" || self || normalizePhone(m.phone || "") === "") {
              refused += 1;
              continue;
            }
            rows.push({ ...base, normalized_phone: normalizePhone(m.phone || ""), marketing_sms_status: "opted_in", marketing_sms_source: "staff_attestation", marketing_sms_note: attestation.slice(0, 500), marketing_sms_at: now });
          } else rows.push({ ...base, marketing_sms_status: "opted_out", marketing_sms_source: "staff", marketing_sms_note: "Turned off by staff", marketing_sms_at: now });
        } else {
          if (value === "in") {
            if ((pref?.marketing_email_status === "unsubscribed" && pref?.marketing_email_source !== "staff") || !/@/.test(m.email || "")) {
              refused += 1;
              continue;
            }
            rows.push({ ...base, marketing_email_status: "subscribed", marketing_email_source: "staff_attestation", marketing_email_at: now });
          } else rows.push({ ...base, marketing_email_status: "unsubscribed", marketing_email_source: "staff", marketing_email_at: now });
        }
        changed += 1;
      }
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await admin.from("customer_communication_preferences").upsert(rows.slice(i, i + 500), { onConflict: "member_id" });
        if (error) throw error;
      }
      await audit("marketing_consent_set_by_staff", { channel, value, changed, refused, attestation: value === "in" ? attestation.slice(0, 500) : null });
      return json({ ok: true, changed, refused });
    }

    return fail("Unsupported campaigns action.", 400, "unsupported_action");
  } catch (error) {
    console.error("marketing-campaigns", error);
    return json({ ok: false, error: { code: "failed", message: error instanceof Error ? error.message : "Something went wrong." } }, 500);
  }
});
