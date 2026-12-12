// Automations runner.
//
// The database starts runs (automation_runs) when a trigger happens and calls
// this with {action:"tick"} right away and every minute while anything is due
// (x-rewash-cron-secret, key "automations"). Each tick claims due runs and
// walks each one's steps until it reaches a wait or the end.
//
// Texts: 8 AM to 8 PM in the automation's time zone only; outside that the
// run waits for the morning. A customer gets texts only when they agreed to
// texts and never after STOP (sendTransactionalSms). A lead who isn't a
// customer yet gets texts only when they ticked a text consent box (quote
// form, Facebook form disclaimer, website post with sms_consent) and never
// after STOP. Emails skip customers who turned off email updates.
//
// Step rules (paths, waits, conditions, stop rules) live in
// _shared/automations.mjs and are shared with the Automations screen.
//
// Deployed with --no-verify-jwt so the database can call it; the secret is
// checked here.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, cors, json, messagesPath, normalizePhone, sendTransactionalSms, statusCallbackUrl, twilioRequest } from "../_shared/messaging.ts";
import { orgTwilio } from "../_shared/twilio-accounts.ts";
import { fail } from "../_shared/stripe.ts";
import { appOrigin, notify, ORG_FIELDS, sendEmail } from "../_shared/sales.ts";
import {
  branchPath,
  cleanTag,
  describeStep,
  evaluateCondition,
  fillTemplate,
  finalText,
  findPath,
  nextPath,
  nextTextTime,
  stepAt,
  stopReason,
  waitMinutes,
} from "../_shared/automations.mjs";
import { reviewCode } from "../_shared/reviews.mjs";

type Admin = ReturnType<typeof adminClient>;
const MAX_RUNS_PER_TICK = 80;
const MAX_STEPS_PER_PASS = 30;
const MEMBER_COLS = "id,organization_id,first_name,last_name,email,phone,notification_email";

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c]!);

function emailHtml(org: any, body: string, footer: string) {
  const color = esc(org.primary_color || "#0797b4");
  const paragraphs = esc(body)
    .split(/\n{2,}/)
    .map((p) => `<p style="font-size:16px;line-height:1.6;color:#2b4a52;margin:0 0 16px">${p.replace(/\n/g, "<br>").replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:' + color + '">$1</a>')}</p>`)
    .join("");
  return `<!doctype html><html><body style="margin:0;background:#f3f7f8;font-family:Arial,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:30px 16px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:590px;background:#fff;border-radius:18px;overflow:hidden;border:1px solid #dce7e9"><tr><td style="height:6px;background:${color}"></td></tr><tr><td style="padding:28px">${org.logo_url ? `<img src="${esc(org.logo_url)}" alt="${esc(org.name)}" style="display:block;max-width:150px;max-height:70px;margin-bottom:22px">` : `<div style="font-size:19px;font-weight:800;color:#123e49;margin-bottom:22px">${esc(org.name)}</div>`}${paragraphs}<p style="font-size:12px;line-height:1.5;color:#91a0a5;margin:24px 0 0">${esc(footer)}</p></td></tr></table></td></tr></table></body></html>`;
}

/** Text a lead who isn't a customer yet. Same checks as sendTransactionalSms, with the lead's own consent. */
async function textLead(admin: Admin, organizationId: string, lead: any, body: string, key: string) {
  const to = normalizePhone(lead.phone || "");
  if (!to) return { skipped: true, reason: "missing_phone" };
  if (lead.sms_opted_out_at) return { skipped: true, reason: "opted_out" };
  const [{ data: settings }, { data: number }, { data: stopped }] = await Promise.all([
    admin.from("organization_messaging_settings").select("status,outbound_enabled,messaging_service_sid").eq("organization_id", organizationId).maybeSingle(),
    admin.from("organization_phone_numbers").select("phone_number").eq("organization_id", organizationId).eq("is_primary", true).eq("status", "active").maybeSingle(),
    admin.from("customer_communication_preferences").select("member_id").eq("organization_id", organizationId).eq("normalized_phone", to).eq("sms_consent_status", "opted_out").limit(1),
  ]);
  if (stopped?.length) return { skipped: true, reason: "opted_out" };
  if (!lead.sms_consent) return { skipped: true, reason: "consent_required" };
  if (!settings?.outbound_enabled || settings.status !== "active" || !settings.messaging_service_sid || !number?.phone_number)
    return { skipped: true, reason: "messaging_not_active" };
  const twilio = await orgTwilio(admin, organizationId);
  if (twilio.paused) return { skipped: true, reason: "texting_paused" };
  const contactName = `${lead.first_name || ""} ${lead.last_name || ""}`.trim() || to;
  let { data: conversation } = await admin
    .from("conversations")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("channel", "sms")
    .eq("normalized_phone", to)
    .maybeSingle();
  if (!conversation) {
    const { data, error } = await admin
      .from("conversations")
      .insert({ organization_id: organizationId, member_id: null, channel: "sms", normalized_phone: to, contact_name: contactName, status: "open", updated_at: new Date().toISOString() })
      .select("id")
      .single();
    if (error) throw error;
    conversation = data;
  }
  const provider = await twilioRequest(
    messagesPath(twilio.creds),
    { method: "POST", body: new URLSearchParams({ To: to, MessagingServiceSid: settings.messaging_service_sid, Body: body, StatusCallback: statusCallbackUrl() }) },
    twilio.creds,
  );
  const { error } = await admin.from("messages").insert({
    organization_id: organizationId,
    conversation_id: conversation!.id,
    member_id: null,
    sender_type: "staff",
    body,
    channel: "sms",
    direction: "outbound",
    message_type: "automated",
    from_phone: number.phone_number,
    to_phone: to,
    provider: "twilio",
    provider_message_sid: provider.sid,
    provider_status: provider.status || "queued",
    is_automated: true,
    automation_key: key,
    sent_at: new Date().toISOString(),
  });
  if (error) throw error;
  await admin.from("conversations").update({ updated_at: new Date().toISOString() }).eq("id", conversation!.id);
  return { sent: true };
}

const TEXT_SKIPS: Record<string, string> = {
  missing_phone: "No phone number",
  opted_out: "They replied STOP",
  consent_required: "They haven't agreed to texts",
  messaging_not_active: "Company texting isn't set up yet",
  texting_paused: "Texting is paused for this company",
};

type Ctx = {
  admin: Admin;
  run: any;
  automation: any;
  org: any;
  lead: any | null;
  member: any | null;
  profileTags: string[];
  estimateStatus: string | null;
  memberCanText: boolean;
  /** "clicked" / "feedback" / "reviewed" once this person answered a review ask, else "". */
  reviewed: string;
  /** Their /r/<code> link, made the first time a step uses {review_link}. */
  reviewLink?: string;
  reviewRequestId?: string;
};

function facts(ctx: Ctx) {
  const tags = [...(ctx.lead?.tags || []), ...ctx.profileTags];
  return {
    replied: Boolean(ctx.run.last_reply_at),
    stage: ctx.lead?.status || null,
    tags,
    estimateStatus: ctx.estimateStatus,
    estimateApproved: ctx.estimateStatus === "approved" || ctx.lead?.status === "won",
    canText: ctx.member ? ctx.memberCanText : Boolean(ctx.lead?.sms_consent && !ctx.lead?.sms_opted_out_at && ctx.lead?.phone),
    email: ctx.member?.email || ctx.lead?.email || "",
    reviewed: ctx.reviewed,
  };
}

function mergeData(ctx: Ctx) {
  const p = ctx.member || ctx.lead || {};
  const l = ctx.lead || {};
  return {
    first_name: p.first_name || l.first_name,
    last_name: p.last_name || l.last_name,
    company: ctx.org.name,
    services: l.services?.length ? l.services : "service",
    address: [l.address_line1, l.city].filter(Boolean).join(", "),
    phone: p.phone || l.phone,
    email: p.email || l.email,
    source: l.lead_source || "",
    quote_link: `${appOrigin(ctx.org)}/quote/${ctx.org.slug}`,
    review_link: ctx.reviewLink || "",
  };
}

const usesReviewLink = (step: any) => /\{\s*review_link\s*\}/i.test(`${step.body || ""} ${step.subject || ""}`);

/**
 * This person's review link (/r/<code>), one per run so every ask in it
 * shares the same link. "" when the company hasn't saved a Google review link.
 */
async function ensureReviewLink(ctx: Ctx): Promise<string> {
  if (ctx.reviewLink) return ctx.reviewLink;
  const { data: settings } = await ctx.admin
    .from("organization_review_settings")
    .select("google_review_url")
    .eq("organization_id", ctx.org.id)
    .maybeSingle();
  if (!settings?.google_review_url) return "";
  let { data: request } = await ctx.admin.from("review_requests").select("id,code").eq("run_id", ctx.run.id).maybeSingle();
  for (let tries = 0; !request && tries < 4; tries++) {
    const { data, error } = await ctx.admin
      .from("review_requests")
      .insert({ organization_id: ctx.org.id, code: reviewCode(), member_id: ctx.member?.id || null, lead_id: ctx.lead?.id || null, run_id: ctx.run.id })
      .select("id,code")
      .single();
    if (!error) request = data;
    else if (!/duplicate|unique/i.test(error.message)) throw error;
    else ({ data: request } = await ctx.admin.from("review_requests").select("id,code").eq("run_id", ctx.run.id).maybeSingle());
  }
  if (!request) throw new Error("Could not make a review link.");
  ctx.reviewRequestId = request.id;
  ctx.reviewLink = `${appOrigin(ctx.org)}/r/${request.code}`;
  return ctx.reviewLink;
}

async function countReviewAsk(ctx: Ctx) {
  if (!ctx.reviewRequestId) return;
  const { data } = await ctx.admin.from("review_requests").select("sent_count").eq("id", ctx.reviewRequestId).maybeSingle();
  await ctx.admin
    .from("review_requests")
    .update({ sent_count: (data?.sent_count || 0) + 1, last_sent_at: new Date().toISOString() })
    .eq("id", ctx.reviewRequestId);
}

async function log(ctx: Ctx, step: any, status: string, detail: string) {
  await ctx.admin.from("automation_run_log").insert({
    run_id: ctx.run.id,
    organization_id: ctx.run.organization_id,
    step_id: step?.id || null,
    step_type: step?.type || null,
    status,
    detail: detail.slice(0, 500),
  });
}

async function save(ctx: Ctx, patch: Record<string, unknown>) {
  Object.assign(ctx.run, patch);
  const { error } = await ctx.admin
    .from("automation_runs")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", ctx.run.id);
  if (error) throw error;
}

async function finish(ctx: Ctx, status: "done" | "stopped" | "failed", reason: string, error?: string) {
  await save(ctx, { status, stop_reason: reason, finished_at: new Date().toISOString(), next_run_at: null, locked_at: null, step_armed: false, last_error: error || null });
}

async function setTags(ctx: Ctx, tag: string, add: boolean) {
  const has = (list: string[]) => list.some((t) => t.toLowerCase() === tag.toLowerCase());
  const change = (list: string[]) => (add ? (has(list) ? list : [...list, tag]) : list.filter((t) => t.toLowerCase() !== tag.toLowerCase()));
  if (ctx.lead) {
    const tags = change(ctx.lead.tags || []);
    const { error } = await ctx.admin.from("leads").update({ tags }).eq("id", ctx.lead.id);
    if (error) throw error;
    ctx.lead.tags = tags;
    return "lead";
  }
  if (ctx.member) {
    const tags = change(ctx.profileTags);
    const { error } = await ctx.admin
      .from("customer_profiles")
      .upsert({ member_id: ctx.member.id, organization_id: ctx.org.id, tags, updated_at: new Date().toISOString() }, { onConflict: "member_id" });
    if (error) throw error;
    ctx.profileTags = tags;
    return "customer";
  }
  return "";
}

/** Runs one step. Returns "next", {branch}, or {wait: Date, for}. */
async function runStep(ctx: Ctx, step: any): Promise<"next" | "end" | "no_review_link" | { branch: "yes" | "no" } | { wait: Date; for: "time" | "reply" | "text_hours" }> {
  const { admin, org, run, automation } = ctx;
  if ((step.type === "send_text" || step.type === "send_email") && usesReviewLink(step)) {
    if (step.type === "send_text") {
      // Don't make the link at night; the text waits for 8 AM below.
      const when = nextTextTime(new Date(), automation.time_zone);
      if (when.getTime() > Date.now() + 60000) return { wait: when, for: "text_hours" };
    }
    if (!(await ensureReviewLink(ctx))) {
      await log(ctx, step, "skipped", "Not sent: add your Google review link in Reviews first");
      return "no_review_link";
    }
  }
  const data = mergeData(ctx);
  switch (step.type) {
    case "send_text": {
      const when = nextTextTime(new Date(), automation.time_zone);
      if (when.getTime() > Date.now() + 60000) return { wait: when, for: "text_hours" };
      const body = finalText(fillTemplate(step.body, data), org.name);
      const key = `automation:${run.id}:${step.id}`;
      let out: any;
      try {
        out = ctx.member
          ? await sendTransactionalSms(admin, org.id, ctx.member, body, key)
          : ctx.lead
            ? await textLead(admin, org.id, ctx.lead, body, key)
            : { skipped: true, reason: "missing_phone" };
      } catch (e) {
        out = { skipped: true, reason: e instanceof Error ? e.message : "text_failed", failed: true };
      }
      if (out?.sent) {
        await log(ctx, step, "done", `Texted: ${body}`);
        if (usesReviewLink(step)) await countReviewAsk(ctx);
      }
      else await log(ctx, step, "skipped", `Text not sent: ${TEXT_SKIPS[out?.reason] || out?.reason || "unknown"}`);
      return "next";
    }
    case "send_email": {
      const to = ctx.member?.email || ctx.lead?.email;
      if (!to || !/@/.test(to)) {
        await log(ctx, step, "skipped", "Email not sent: no email address");
        return "next";
      }
      if (ctx.member && ctx.member.notification_email === false) {
        await log(ctx, step, "skipped", "Email not sent: they turned off email updates");
        return "next";
      }
      const subject = fillTemplate(step.subject, data).slice(0, 200);
      const body = fillTemplate(step.body, data);
      const result = await sendEmail(
        { ...org },
        to,
        subject,
        emailHtml(org, body, `You're getting this because you contacted ${org.name}. Reply to this email with any questions.`),
      );
      await log(ctx, step, result.ok ? "done" : "failed", result.ok ? `Emailed ${to}: ${subject}` : `Email failed: ${result.error}`);
      if (result.ok && usesReviewLink(step)) await countReviewAsk(ctx);
      return "next";
    }
    case "wait":
      return { wait: new Date(Date.now() + waitMinutes(step) * 60000), for: "time" };
    case "wait_reply":
      if (run.last_reply_at) return "next";
      return { wait: new Date(Date.now() + waitMinutes(step) * 60000), for: "reply" };
    case "if": {
      const yes = evaluateCondition(step, facts(ctx));
      await log(ctx, step, "done", `${describeStep(step)}: ${yes ? "Yes" : "No"}`);
      return { branch: yes ? "yes" : "no" };
    }
    case "add_tag":
    case "remove_tag": {
      const tag = cleanTag(step.tag);
      const where = tag ? await setTags(ctx, tag, step.type === "add_tag") : "";
      await log(ctx, step, where ? "done" : "skipped", where ? `${step.type === "add_tag" ? "Added" : "Removed"} tag "${tag}"` : "No lead or customer to tag");
      return "next";
    }
    case "move_stage": {
      if (!ctx.lead) {
        await log(ctx, step, "skipped", "Not a lead, so there's no stage to move");
        return "next";
      }
      if (ctx.lead.status !== step.stage) {
        const { error } = await admin.from("leads").update({ status: step.stage }).eq("id", ctx.lead.id);
        if (error) throw error;
        ctx.lead.status = step.stage;
      }
      await log(ctx, step, "done", describeStep(step));
      return "next";
    }
    case "notify_team": {
      const who = `${data.first_name || ""} ${data.last_name || ""}`.trim() || "Someone";
      const body = fillTemplate(step.body || `${who} reached "${automation.name}".`, data);
      await notify(admin, org.id, "automation", `${automation.name}: ${who}`, body, ctx.lead ? "Leads" : "Automations", ctx.member?.id || null, `automation:${run.id}:${step.id}`);
      await log(ctx, step, "done", `Alerted the team: ${body}`);
      return "next";
    }
    case "stop":
      await log(ctx, step, "done", "End automation");
      return "end";
    default:
      await log(ctx, step, "skipped", `Unknown step ${step.type}`);
      return "next";
  }
}

async function load(admin: Admin, run: any, cache: Map<string, any>): Promise<Ctx | null> {
  const autoKey = `a:${run.automation_id}`;
  if (!cache.has(autoKey)) {
    const { data } = await admin.from("automations").select("*").eq("id", run.automation_id).maybeSingle();
    cache.set(autoKey, data);
  }
  const automation = cache.get(autoKey);
  if (!automation) return null;
  const orgKey = `o:${run.organization_id}`;
  if (!cache.has(orgKey)) {
    const { data } = await admin.from("organizations").select(ORG_FIELDS).eq("id", run.organization_id).maybeSingle();
    cache.set(orgKey, data);
  }
  const org = cache.get(orgKey);
  const [{ data: lead }, { data: member }] = await Promise.all([
    run.lead_id ? admin.from("leads").select("*").eq("id", run.lead_id).maybeSingle() : Promise.resolve({ data: null }),
    run.member_id ? admin.from("members").select(MEMBER_COLS).eq("id", run.member_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  let profileTags: string[] = [];
  let memberCanText = false;
  if (member) {
    const [{ data: profile }, { data: pref }] = await Promise.all([
      admin.from("customer_profiles").select("tags").eq("member_id", member.id).maybeSingle(),
      admin.from("customer_communication_preferences").select("sms_consent_status").eq("member_id", member.id).maybeSingle(),
    ]);
    profileTags = profile?.tags || [];
    memberCanText = pref?.sms_consent_status === "opted_in" && Boolean(member.phone);
  }
  let estimateStatus: string | null = null;
  const estimateId = run.estimate_id || lead?.estimate_id;
  if (estimateId) {
    const { data } = await admin.from("estimates").select("status").eq("id", estimateId).maybeSingle();
    estimateStatus = data?.status || null;
  }
  // Already tapped Google, sent private feedback, or reviewed (any ask, any run).
  let reviewed = "";
  if (automation.stop_on_review && (member || lead)) {
    const who = [member && `member_id.eq.${member.id}`, lead && `lead_id.eq.${lead.id}`].filter(Boolean).join(",");
    const { data: answered } = await admin
      .from("review_requests")
      .select("clicked_at,feedback_at,reviewed_at")
      .eq("organization_id", run.organization_id)
      .or(who)
      .order("created_at", { ascending: false })
      .limit(30);
    const a = (answered || []).find((x: any) => x.clicked_at || x.feedback_at || x.reviewed_at);
    reviewed = a ? (a.clicked_at || a.reviewed_at ? "reviewed" : "feedback") : "";
  }
  return { admin, run, automation, org, lead, member, profileTags, estimateStatus, memberCanText, reviewed };
}

async function runOne(admin: Admin, run: any, cache: Map<string, any>) {
  const ctx = await load(admin, run, cache);
  if (!ctx) {
    await admin.from("automation_runs").update({ status: "stopped", stop_reason: "automation_deleted", finished_at: new Date().toISOString(), next_run_at: null }).eq("id", run.id);
    return "automation_deleted";
  }
  const { automation } = ctx;
  if (!automation.enabled) return (await finish(ctx, "stopped", "automation_off"), "automation_off");
  if (!ctx.lead && !ctx.member) return (await finish(ctx, "stopped", "no_contact"), "no_contact");

  const steps = Array.isArray(automation.steps) ? automation.steps : [];
  let path = run.step_id ? findPath(steps, run.step_id) : Array.isArray(run.step_path) ? run.step_path : [0];
  if (!path) return (await finish(ctx, "stopped", "step_removed"), "step_removed");
  let armed = Boolean(run.step_armed);

  for (let i = 0; i < MAX_STEPS_PER_PASS; i++) {
    const why = stopReason(automation, facts(ctx));
    if (why) {
      await finish(ctx, "stopped", why);
      return why;
    }
    const step = path ? stepAt(steps, path) : null;
    if (!step) {
      await finish(ctx, "done", "finished");
      return "finished";
    }
    let outcome: Awaited<ReturnType<typeof runStep>>;
    if (armed && (step.type === "wait" || step.type === "wait_reply")) {
      // The wait this run started has ended (time is up, or they replied).
      await log(ctx, step, "done", step.type === "wait_reply" ? (run.last_reply_at ? "They replied" : "No reply in time") : describeStep(step));
      outcome = "next";
    } else {
      outcome = await runStep(ctx, step);
    }
    armed = false;
    if (outcome === "end") {
      await finish(ctx, "stopped", "ended");
      return "ended";
    }
    if (outcome === "no_review_link") {
      await finish(ctx, "stopped", "no_review_link");
      return "no_review_link";
    }
    if (typeof outcome === "object" && "wait" in outcome) {
      const startsWait = outcome.for !== "text_hours";
      if (outcome.for === "text_hours") await log(ctx, step, "waiting", "Waiting for 8 AM to text");
      await save(ctx, {
        status: "waiting",
        step_id: step.id,
        step_path: path,
        step_armed: startsWait,
        waiting_for: outcome.for,
        next_run_at: outcome.wait.toISOString(),
        locked_at: null,
      });
      return "waiting";
    }
    path = typeof outcome === "object" && "branch" in outcome ? branchPath(steps, path!, outcome.branch) : nextPath(steps, path!);
    const next = path ? stepAt(steps, path) : null;
    await save(ctx, { steps_done: (ctx.run.steps_done || 0) + 1, step_id: next?.id || null, step_path: path || [], step_armed: false });
  }
  // Very long chains of instant steps: carry on next tick.
  await save(ctx, { status: "waiting", next_run_at: new Date().toISOString(), locked_at: null, waiting_for: "time" });
  return "continued";
}

async function tick(admin: Admin) {
  const { data: runs, error } = await admin.rpc("care_automation_claim", { p_limit: MAX_RUNS_PER_TICK });
  if (error) throw error;
  const cache = new Map<string, any>();
  const report: Record<string, unknown>[] = [];
  for (const run of runs || []) {
    try {
      report.push({ id: run.id, result: await runOne(admin, run, cache) });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error("automation run failed", run.id, message);
      // Try again in 15 minutes; give up after a few failures.
      const failures = Number(String(run.last_error || "").match(/^\[(\d+)\]/)?.[1] || 0) + 1;
      await admin
        .from("automation_runs")
        .update(
          failures >= 4
            ? { status: "failed", stop_reason: "error", last_error: `[${failures}] ${message}`.slice(0, 500), finished_at: new Date().toISOString(), next_run_at: null, locked_at: null }
            : { status: "waiting", last_error: `[${failures}] ${message}`.slice(0, 500), next_run_at: new Date(Date.now() + 15 * 60000).toISOString(), locked_at: null },
        )
        .eq("id", run.id);
      report.push({ id: run.id, error: message });
    }
  }
  return report;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = adminClient();
    const body = await req.json().catch(() => ({}));
    if (String(body.action || "") !== "tick") return fail("Unknown action.", 400);
    const supplied = req.headers.get("x-rewash-cron-secret") || "";
    const { data: secret } = await admin.from("internal_cron_secrets").select("secret").eq("key", "automations").maybeSingle();
    if (!supplied || !secret?.secret || supplied !== secret.secret) return fail("Not allowed.", 403);
    const done = await tick(admin);
    return json({ ok: true, count: done.length, runs: done });
  } catch (error) {
    console.error(error);
    return fail(error instanceof Error ? error.message : "Request failed.", 500);
  }
});
