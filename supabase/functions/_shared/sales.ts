// Estimates and invoices: shared by sales-send (staff), sales-public (the
// customer's private links) and stripe-webhook (card payments).
import { DEFAULT_TIME_ZONE, orgTimeZone } from "./time-zone.ts";
import { type adminClient, sendTransactionalSms } from "./messaging.ts";
import {
  depositCents,
  depositLabel,
  estimateProblem,
  formatMoney,
  fromCents,
  FREQUENCIES,
  oneTimeTotals,
  planSchedule,
  planTotals,
  toCents,
} from "./sales-math.mjs";
import { agreementPlanColumns } from "./plan-schedule.mjs";

export type Admin = ReturnType<typeof adminClient>;

export const hashToken = async (token: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))))
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
export const newToken = () => `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "");

const escape = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c]!,
  );

/** Today in a company's time zone (Eastern when none is given). */
export const todayEastern = (zone: string = DEFAULT_TIME_ZONE) => new Date().toLocaleDateString("en-CA", { timeZone: zone });
export const addDays = (isoDate: string, days: number) => {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
export const longDay = (isoDate?: string | null) =>
  isoDate
    ? new Date(`${isoDate}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })
    : "";

export const ORG_FIELDS = "id,name,slug,program_name,logo_url,primary_color,accent_color,support_email,custom_domain";
export const MEMBER_FIELDS = "id,organization_id,first_name,last_name,email,phone";

/** Where links in emails and texts point: the company's own domain when it has one. */
export function appOrigin(org: any, asked?: string) {
  const base = String(Deno.env.get("APP_BASE_URL") || "https://app.rewashclub.com").replace(/\/$/, "");
  try {
    const url = new URL(String(asked || ""));
    const allowed = [new URL(base).hostname, org?.custom_domain, "localhost"].filter(Boolean);
    if (allowed.includes(url.hostname)) return url.origin;
  } catch {
    // fall through to the default
  }
  return base;
}

/** Email from the company's name, through Resend. */
export async function sendEmail(org: any, to: string, subject: string, html: string) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return { ok: false, error: "Email delivery is not set up." };
  const configured =
    Deno.env.get("AGREEMENT_EMAIL_FROM") || Deno.env.get("VISIT_EMAIL_FROM") || "ReWash Club <info@kiddsprowash.com>";
  const address = configured.match(/<([^>]+)>/)?.[1] || configured;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: `${org.name} <${address}>`,
      to: [to],
      reply_to: org.support_email || undefined,
      subject,
      html,
    }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) return { ok: false, error: result?.message || `Email provider error ${response.status}` };
  return { ok: true, id: result.id };
}

/** A simple branded email with one button. */
export function brandedEmail(org: any, o: { tag: string; heading: string; intro: string; boxTitle: string; boxLine: string; button: string; url: string; footer: string }) {
  const color = escape(org.primary_color || "#0797b4");
  return `<!doctype html><html><body style="margin:0;background:#f3f7f8;font-family:Arial,sans-serif;color:#163f49"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:34px 16px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:590px;background:#fff;border-radius:20px;overflow:hidden;border:1px solid #dce7e9"><tr><td style="height:8px;background:${color}"></td></tr><tr><td style="padding:30px">${org.logo_url ? `<img src="${escape(org.logo_url)}" alt="${escape(org.name)}" style="display:block;max-width:150px;max-height:76px;margin-bottom:24px">` : `<div style="font-size:19px;font-weight:800;margin-bottom:24px">${escape(org.name)}</div>`}<div style="font-size:12px;font-weight:800;letter-spacing:.12em;color:${color};margin-bottom:10px">${escape(o.tag)}</div><h1 style="font-size:28px;line-height:1.15;margin:0 0 14px;color:#123e49">${escape(o.heading)}</h1><p style="font-size:16px;line-height:1.6;color:#60777d;margin:0 0 22px">${escape(o.intro)}</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f8f9;border-radius:14px;margin-bottom:24px"><tr><td style="padding:18px"><b style="display:block;font-size:15px;color:#244f59">${escape(o.boxTitle)}</b><span style="display:block;font-size:13px;color:#72868c;margin-top:6px">${escape(o.boxLine)}</span></td></tr></table>${o.button ? `<a href="${escape(o.url)}" style="display:inline-block;background:${color};color:#fff;text-decoration:none;border-radius:11px;padding:14px 20px;font-size:14px;font-weight:800">${escape(o.button)}</a>` : ""}<p style="font-size:12px;line-height:1.5;color:#91a0a5;margin:28px 0 0">${escape(o.footer)}</p></td></tr></table></td></tr></table></body></html>`;
}

/** Staff confirmed the customer asked for this by text (see sendTransactionalSms). */
export type Requested = { actorAuthUserId: string | null; note: string } | null;

/** Whole dollars without ".00". */
const money = (cents: number) => formatMoney(cents).replace(/\.00$/, "");

/**
 * The estimate email: a branded header, the plan (price, savings, what's
 * included) when there is one, the one-time choices, and one big button.
 */
export function estimateEmail(org: any, estimate: any, member: any, url: string) {
  const color = escape(org.primary_color || "#0797b4");
  const options = estimate.options || [];
  const plan = options.find((o: any) => o.kind === "plan");
  const oneTime = options.filter((o: any) => o.kind !== "plan");
  const t = plan ? planTotals(plan) : null;
  const savings = t && t.oneTimeYear > t.planYear ? t.oneTimeYear - t.planYear : 0;
  const brand = org.logo_url
    ? `<img src="${escape(org.logo_url)}" alt="${escape(org.name)}" style="display:block;max-width:150px;max-height:56px;border-radius:8px;background:#fff;padding:4px">`
    : `<div style="font-size:18px;font-weight:800;color:#fff">${escape(org.name)}</div>`;
  const planBlock = t
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:2px solid ${color};border-radius:16px;margin:0 0 18px"><tr><td style="padding:20px">
<div style="display:inline-block;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${color};margin-bottom:6px">Our recommendation</div>
<div style="font-size:19px;font-weight:800;color:#123e49;margin-bottom:8px">${escape(plan.name)}</div>
<div style="font-size:34px;font-weight:800;color:#123e49;line-height:1">${money(t.periodCents)}<span style="font-size:15px;font-weight:600;color:#60777d">/${escape(FREQUENCIES[t.frequency as "monthly"].label)}</span></div>
${t.prepayMonths ? `<div style="font-size:13px;color:#72868c;margin-top:6px">First payment ${money(t.firstPaymentCents)} (${t.prepayMonths} months), then monthly</div>` : plan.service_plan && t.setup ? `<div style="font-size:13px;color:#72868c;margin-top:6px">First payment ${money(t.setup)} for your first visit, then every ${escape(FREQUENCIES[t.frequency as "monthly"].label)}</div>` : ""}
${savings ? `<div style="margin-top:14px;padding:11px 13px;border-radius:10px;background:#e7f6ee;color:#1d7a4c;font-size:15px;font-weight:700">You save ${money(savings)} a year vs booking it all one time</div>` : ""}
<div style="font-size:13px;color:#60777d;margin-top:14px;line-height:1.7">${t.lines
        .slice(0, 12)
        .map((l: any) => `<span style="color:#1d7a4c">&#10003;</span> ${escape(l.name)}`)
        .join("<br>")}</div>
</td></tr></table>`
    : "";
  const oneTimeRows = oneTime
    .map((o: any) => {
      const total = oneTimeTotals(o, Number(estimate.tax_rate || 0)).total;
      return `<tr><td style="padding:10px 0;border-top:1px solid #e5eef0;font-size:15px;color:#244f59">${escape(o.name)}</td><td align="right" style="padding:10px 0;border-top:1px solid #e5eef0;font-size:15px;font-weight:700;color:#123e49;white-space:nowrap">${money(total)}</td></tr>`;
    })
    .join("");
  const oneTimeBlock = oneTime.length
    ? `<div style="font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#72868c;margin:4px 0 2px">${plan ? "Or book one time" : "Your options"}</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px">${oneTimeRows}</table>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#f3f7f8;font-family:Arial,sans-serif;color:#163f49"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:28px 12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border-radius:20px;overflow:hidden;border:1px solid #dce7e9">
<tr><td style="background:${color};padding:24px 26px">${brand}<div style="font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:rgba(255,255,255,.8);margin-top:18px">Estimate #${escape(estimate.number)}</div><div style="font-size:26px;font-weight:800;line-height:1.2;color:#fff;margin-top:4px">${escape(estimate.title)}</div></td></tr>
<tr><td style="padding:24px 26px">
<p style="font-size:16px;line-height:1.6;color:#3f5a61;margin:0 0 20px">Hi ${escape(member.first_name || "there")}, thanks for having us out. Here's your estimate from ${escape(org.name)}. Pick the option you want and approve it online. No account needed.</p>
${planBlock}${oneTimeBlock}${oneTime.length && depositLabel(estimate) ? `<p style="font-size:14px;line-height:1.5;color:#3f5a61;margin:0 0 18px">${plan ? "One-time work needs" : "To book, we ask for"} a ${escape(depositLabel(estimate))} deposit when you approve. It comes off your final invoice.</p>` : ""}
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center"><a href="${escape(url)}" style="display:block;background:${color};color:#fff;text-decoration:none;border-radius:12px;padding:16px 20px;font-size:16px;font-weight:800;text-align:center">View and approve your estimate</a></td></tr></table>
<p style="font-size:12px;line-height:1.5;color:#91a0a5;margin:22px 0 0;text-align:center">${estimate.valid_until ? `Prices are good until ${escape(longDay(estimate.valid_until))}. ` : ""}Questions? Just reply to this email.</p>
</td></tr></table></td></tr></table></body></html>`;
}

/**
 * Tell a one-time customer their tech is on the way, or the job is done:
 * a text (if they agreed to texts) and an email.
 */
export async function deliverJobStatus(admin: Admin, job: any, org: any, member: any, status: "on_the_way" | "completed", techName: string | null) {
  const onWay = status === "on_the_way";
  const who = techName || job.technician_name || "Your technician";
  const message = onWay
    ? `${who} is on the way for your ${job.title}.`
    : `Your ${job.title} is done. Thank you for choosing ${org.name}!${job.total > 0 ? " Your invoice will follow." : ""}`;
  const sms = await textCustomer(admin, org, member, `${org.name}: ${message}`, `job_status:${job.id}:${status}`);
  let email: any = { skipped: true };
  if (member.email && member.notification_email !== false)
    email = await sendEmail(
      org,
      member.email,
      onWay ? `${org.name}: your technician is on the way` : `${org.name}: your job is done`,
      brandedEmail(org, {
        tag: onWay ? "ON THE WAY" : "JOB COMPLETE",
        heading: onWay ? "Your technician is on the way" : "Your job is done",
        intro: `Hi ${member.first_name || "there"}, ${message}`,
        boxTitle: job.title,
        boxLine: [job.properties?.address_line1, job.properties?.city].filter(Boolean).join(", ") || "Your property",
        button: "",
        url: "",
        footer: "Questions? Just reply to this email.",
      }),
    );
  return { sms, email };
}

/** Text the customer if they opted in (or asked for this text) and the company's texting is live. */
export async function textCustomer(admin: Admin, org: any, member: any, body: string, key: string, requested: Requested = null) {
  try {
    return await sendTransactionalSms(admin, org.id, member, `${body} Reply STOP to opt out.`, key, requested);
  } catch (error) {
    return { skipped: true, reason: error instanceof Error ? error.message : "text_failed" };
  }
}

export const smsNote = (sms: any) =>
  sms?.sent
    ? "Text sent."
    : sms?.reason === "consent_required"
      ? "No text: the customer hasn't agreed to texts. If they gave you this number and asked for it by text, tick that box and send again."
      : sms?.reason === "opted_out"
        ? "No text: the customer replied STOP to your texts."
      : sms?.reason === "missing_phone"
        ? "No text: no phone number on file."
        : sms?.reason === "messaging_not_active"
          ? "No text: company texting isn't set up yet."
        : sms?.reason === "texting_paused"
          ? "No text: texting is paused for your company. Contact ReWash Club support."
          : sms?.reason
            ? `Text not sent: ${sms.reason}`
            : "";

/** Bell alert for the company (also emailed/texted by notify-admins). */
export async function notify(admin: Admin, organizationId: string, event: string, title: string, body: string | null, section: string, memberId: string | null, dedupe: string | null) {
  const { error } = await admin.from("admin_notifications").insert({
    organization_id: organizationId,
    event_type: event,
    title,
    body,
    section,
    member_id: memberId,
    dedupe_key: dedupe,
  });
  if (error && error.code !== "23505") console.error("alert not saved", error.message);
}

export const personName = (m: any) => `${m?.first_name || ""} ${m?.last_name || ""}`.trim() || "A customer";

// ---------------------------------------------------------------------------
// Estimates

/** Make (or replace) the estimate's private link. Earlier links stop working. */
export async function issueEstimateLink(admin: Admin, estimate: any, org: any, origin: string) {
  const token = newToken();
  const valid = estimate.valid_until || addDays(todayEastern(await orgTimeZone(admin, estimate.organization_id)), 30);
  const expires = new Date(`${addDays(valid, 60)}T23:59:59Z`).toISOString();
  const { error } = await admin
    .from("estimates")
    .update({
      public_token_hash: await hashToken(token),
      public_token_expires_at: expires,
      status: estimate.status === "draft" ? "sent" : estimate.status,
      sent_at: estimate.sent_at || new Date().toISOString(),
      valid_until: valid,
    })
    .eq("id", estimate.id);
  if (error) throw new Error(`The link could not be saved: ${error.message}`);
  return `${appOrigin(org, origin)}/estimate?token=${encodeURIComponent(token)}`;
}

/** The lowest price the customer could pick, for emails ("from $450"). */
export function estimateFromPrice(estimate: any) {
  const prices = (estimate.options || []).map((o: any) =>
    o.kind === "plan" ? null : oneTimeTotals(o, Number(estimate.tax_rate || 0)).total,
  ).filter((n: number | null) => n !== null) as number[];
  return prices.length ? Math.min(...prices) : 0;
}

export async function deliverEstimate(admin: Admin, estimate: any, org: any, member: any, url: string, how: string, requested: Requested = null) {
  const out: { email?: any; sms?: any } = {};
  if (how === "email" || how === "both") {
    if (!member.email) out.email = { ok: false, error: "No email on file." };
    else
      out.email = await sendEmail(
        org,
        member.email,
        `${org.name}: your estimate #${estimate.number}`,
        estimateEmail(org, estimate, member, url),
      );
  }
  if (how === "text" || how === "both")
    out.sms = await textCustomer(
      admin,
      org,
      member,
      `${org.name}: Hi ${member.first_name || "there"}, here's your estimate from ${org.name}: ${url}`,
      `estimate:${estimate.id}:${Date.now()}`,
      requested,
    );
  return out;
}

/**
 * The customer (or staff on their behalf) approves one option.
 * One-time option -> a job waiting for a date (Schedule > Needs attention).
 * Service plan option -> a service agreement with those services; the
 * customer is sent on to sign it and add a card.
 */
export async function approveEstimate(
  admin: Admin,
  estimate: any,
  o: { optionId: string; optional: string[]; signer: string; byStaff: boolean; origin: string },
) {
  if (estimate.status === "approved") throw new Error("This estimate was already approved.");
  if (estimate.status === "declined" && !o.byStaff) throw new Error("This estimate was declined. Ask for a new one.");
  if (estimate.status === "draft" && !o.byStaff) throw new Error("This estimate hasn't been sent yet.");
  if (!o.byStaff && estimate.valid_until && estimate.valid_until < todayEastern(await orgTimeZone(admin, estimate.organization_id)))
    throw new Error("This estimate has expired. Ask for an updated one.");
  const problem = estimateProblem(estimate);
  if (problem) throw new Error(problem);
  const option = (estimate.options || []).find((x: any) => x.id === o.optionId);
  if (!option) throw new Error("Pick one of the options.");
  const org: any = estimate.organizations,
    member: any = estimate.members;
  const now = new Date().toISOString();
  const optional = (option.items || []).filter((i: any) => i.optional && o.optional.includes(i.id)).map((i: any) => i.id);

  // Claim the estimate first so a double tap, two devices, or the customer and
  // staff approving at the same moment can't create two jobs or two plans.
  const { data: claimed, error: claimError } = await admin
    .from("estimates")
    .update({ approved_at: now })
    .eq("id", estimate.id)
    .is("approved_at", null)
    .neq("status", "approved")
    .select("id");
  if (claimError) throw new Error(`The estimate could not be approved: ${claimError.message}`);
  if (!claimed?.length) throw new Error("This estimate was already approved.");
  const release = () => admin.from("estimates").update({ approved_at: null }).eq("id", estimate.id).neq("status", "approved");
  try {
    return await finishApproval();
  } catch (error) {
    await release();
    throw error;
  }

  async function finishApproval() {

    if (option.kind === "plan") {
      const t = planTotals(option);
      const defaults = estimate.plan_defaults || {};
      const labels = Array.isArray(defaults.visit_labels) && defaults.visit_labels.length === 4 ? defaults.visit_labels : ["Q1", "Q2", "Q3", "Q4"];
      if (!estimate.property_id) throw new Error("This customer has no address on file. Ask the company to add it.");
      const row: Record<string, unknown> = {
        member_id: estimate.member_id,
        property_id: estimate.property_id,
        title: option.name?.trim() || defaults.title || `${org.program_name || "Service"} Plan`,
        starts_on: null,
        expires_on: null,
        billing_frequency: t.frequency,
        recurring_amount: fromCents(t.periodCents),
        setup_amount: fromCents(t.setup),
        annual_recurring_value: fromCents(t.planYear),
        terms: defaults.terms || "",
        included_benefits: defaults.included_benefits || [],
        terms_version: defaults.terms_version || "2026.1",
        visit_months: defaults.visit_months || { "1": "Jan–Mar", "2": "Apr–Jun", "3": "Jul–Sep", "4": "Oct–Dec" },
        service_schedule: { ...planSchedule(option), _labels: labels },
        // A saved plan (Plans screen) brings its own visits and timing. The
        // schedule is laid out from today; the customer signs right after.
        ...(option.service_plan
          ? agreementPlanColumns(option.service_plan, todayEastern(await orgTimeZone(admin, estimate.organization_id)))
          : {}),
        internal_notes: `From estimate #${estimate.number}${option.square_feet ? ` (${Number(option.square_feet).toLocaleString("en-US")} sq ft home)` : ""}. One-time value ${formatMoney(t.oneTimeYear)}/yr; customer saves ${formatMoney(t.savingsYear)}/yr.${t.prepayMonths ? ` First payment is ${t.prepayMonths} months of the plan price; monthly billing starts the next month.` : option.service_plan && t.setup ? ` First payment ${formatMoney(t.setup)} pays the first visit; billing starts the next period.` : ""}`,
      };
      const insertAgreement = (r: Record<string, unknown>) =>
        admin.from("service_agreements").insert(r).select("id,title").single();
      let { data: agreement, error } = await insertAgreement(row);
      // Before the plans database update is run these columns don't exist yet.
      if (error && /service_plan_id|visit_spacing_months/.test(error.message || "")) {
        delete row.service_plan_id;
        delete row.visit_spacing_months;
        ({ data: agreement, error } = await insertAgreement(row));
      }
      if (error || !agreement) throw new Error(`The plan could not be created: ${error?.message || "unknown error"}`);
      await admin.from("service_agreement_events").insert({
        agreement_id: agreement.id,
        event_type: "created",
        actor_type: o.byStaff ? "admin" : "member",
        note: `Created from estimate #${estimate.number}.`,
      });
      const token = newToken();
      const { error: tokenError } = await admin.rpc("care_set_agreement_public_token", {
        p_agreement_id: agreement.id,
        p_token_hash: await hashToken(token),
        p_expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
      });
      if (tokenError) throw new Error(`The plan link could not be made: ${tokenError.message}`);
      await admin.from("service_agreements").update({ status: "sent", sent_at: now, updated_at: now }).eq("id", agreement.id);
      await admin
        .from("estimates")
        .update({
          status: "approved",
          approved_at: now,
          signer_name: o.signer || null,
          chosen_option_id: option.id,
          chosen_optional: [],
          chosen_kind: "plan",
          chosen_total: fromCents(t.periodCents),
          agreement_id: agreement.id,
        })
        .eq("id", estimate.id);
      await notify(
        admin, org.id, "estimate_approved",
        `${personName(member)} chose the service plan on estimate #${estimate.number}`,
        `${option.name}: ${formatMoney(t.periodCents)} per ${t.frequency === "monthly" ? "month" : t.frequency === "quarterly" ? "quarter" : t.frequency === "semiannual" ? "6 months" : "year"}. They were sent on to sign the agreement and add a card.`,
        "Agreements", member.id, `estimate_approved:${estimate.id}`,
      );
      return { kind: "plan", agreement_id: agreement.id, agreement_url: `${appOrigin(org, o.origin)}/agreement?token=${encodeURIComponent(token)}` };
    }

    const t = oneTimeTotals(option, Number(estimate.tax_rate || 0), optional);
    const items = t.lines.map(({ cents: _c, optional: _o, ...rest }: any) => rest);
    // A deposit to book (percent or fixed), on what they actually picked.
    const deposit = depositCents(estimate, t.total);
    const { data: job, error } = await admin
      .from("jobs")
      .insert({
        organization_id: org.id,
        member_id: estimate.member_id,
        property_id: estimate.property_id,
        estimate_id: estimate.id,
        title: option.name?.trim() || estimate.title,
        items,
        discount: fromCents(t.discount),
        tax_rate: Number(estimate.tax_rate || 0),
        total: fromCents(t.total),
        office_notes: option.description || null,
        // Only sent when there is one, so companies without the deposits update still work.
        ...(deposit ? { deposit_due: fromCents(deposit) } : {}),
      })
      .select("id")
      .single();
    if (error || !job) throw new Error(`The job could not be created: ${error?.message || "unknown error"}`);
    await admin
      .from("estimates")
      .update({
        status: "approved",
        approved_at: now,
        signer_name: o.signer || null,
        chosen_option_id: option.id,
        chosen_optional: optional,
        chosen_kind: "one_time",
        chosen_total: fromCents(t.total),
        job_id: job.id,
      })
      .eq("id", estimate.id);
    await notify(
      admin, org.id, "estimate_approved",
      `${personName(member)} approved estimate #${estimate.number} (${formatMoney(t.total)})`,
      `${option.name}.${deposit ? ` A ${formatMoney(deposit)} deposit (${depositLabel(estimate)}) is due to book; you'll get an alert when it's paid.` : ""} Pick a day for it in Schedule > Needs attention.`,
      "Schedule", member.id, `estimate_approved:${estimate.id}`,
    );
    return { kind: "one_time", job_id: job.id, deposit_due_cents: deposit };
  }
}

// ---------------------------------------------------------------------------
// Invoices

export async function issueInvoiceLink(admin: Admin, invoice: any, org: any, origin: string, dueDays: number) {
  const token = newToken();
  const changes: Record<string, unknown> = { public_token_hash: await hashToken(token) };
  if (invoice.status === "draft") {
    changes.status = "sent";
    changes.sent_at = new Date().toISOString();
  }
  if (!invoice.due_date) changes.due_date = addDays(todayEastern(await orgTimeZone(admin, invoice.organization_id)), dueDays);
  const { error } = await admin.from("invoices").update(changes).eq("id", invoice.id);
  if (error) throw new Error(`The link could not be saved: ${error.message}`);
  return { url: `${appOrigin(org, origin)}/invoice?token=${encodeURIComponent(token)}`, due: (changes.due_date as string) || invoice.due_date };
}

export async function deliverInvoice(admin: Admin, invoice: any, org: any, member: any, url: string, how: string, due: string | null, requested: Requested = null) {
  const out: { email?: any; sms?: any } = {};
  const amount = formatMoney(Math.max(0, toCents(invoice.total) - toCents(invoice.amount_paid)));
  if (how === "email" || how === "both") {
    if (!member.email) out.email = { ok: false, error: "No email on file." };
    else
      out.email = await sendEmail(
        org,
        member.email,
        `${org.name}: invoice #${invoice.number} for ${amount}`,
        brandedEmail(org, {
          tag: "INVOICE",
          heading: `Invoice #${invoice.number}`,
          intro: `Hi ${member.first_name || "there"}, thank you for choosing ${org.name}. Your invoice is below. You can pay it securely by card.`,
          boxTitle: invoice.title,
          boxLine: `${amount} due${due ? ` by ${longDay(due)}` : ""}`,
          button: "View and pay",
          url,
          footer: "Questions about this invoice? Just reply to this email.",
        }),
      );
  }
  if (how === "text" || how === "both")
    out.sms = await textCustomer(admin, org, member, `${org.name}: Hi ${member.first_name || "there"}, your invoice for ${amount} is ready: ${url}`, `invoice:${invoice.id}:${Date.now()}`, requested);
  return out;
}

/**
 * Record a payment on an invoice (card through Stripe, or cash/check by
 * hand) and mark it paid when the balance reaches zero. Safe to call twice
 * for the same Stripe payment.
 */
export async function recordInvoicePayment(
  admin: Admin,
  invoice: any,
  p: { cents: number; feeCents?: number; method: "card" | "cash" | "check" | "other"; stripeAccountId?: string | null; checkoutSessionId?: string | null; paymentIntentId?: string | null; note?: string | null; receiptUrl?: string | null; jobId?: string | null; label?: string },
) {
  const key = p.paymentIntentId || p.checkoutSessionId || null;
  if (key) {
    const { data: seen } = await admin.from("payments").select("id").eq("stripe_invoice_id", key).maybeSingle();
    if (seen) return { duplicate: true };
  }
  const now = new Date().toISOString();
  const { error: payError } = await admin.from("payments").insert({
    organization_id: invoice.organization_id,
    member_id: invoice.member_id,
    agreement_id: invoice.agreement_id || null,
    invoice_id: invoice.id,
    ...(p.jobId ? { job_id: p.jobId } : {}),
    stripe_account_id: p.stripeAccountId || null,
    // Card payments: the Stripe payment id, so a repeat webhook is ignored.
    stripe_invoice_id: key,
    kind: "other",
    method: p.method,
    amount: p.cents / 100,
    status: "paid",
    // amount is everything collected; a card fee is on top of the invoice.
    description: `${p.label || `Invoice #${invoice.number}`}${p.feeCents ? ` · includes ${formatMoney(p.feeCents)} card fee` : ""}${p.note ? ` · ${p.note}` : ""}`,
    hosted_invoice_url: p.receiptUrl || null,
    paid_at: now,
  });
  if (payError) {
    if (payError.code === "23505") return { duplicate: true };
    throw new Error(`The payment could not be saved: ${payError.message}`);
  }
  // Only the invoice part counts toward what the invoice owes, not the card fee.
  const paid = toCents(invoice.amount_paid) + Math.max(0, p.cents - (p.feeCents || 0));
  const full = paid >= toCents(invoice.total);
  const { error } = await admin
    .from("invoices")
    .update({
      amount_paid: paid / 100,
      ...(full ? { status: "paid", paid_at: now, paid_method: p.method } : {}),
      ...(p.checkoutSessionId ? { stripe_checkout_session_id: p.checkoutSessionId } : {}),
      ...(p.paymentIntentId ? { stripe_payment_intent_id: p.paymentIntentId } : {}),
    })
    .eq("id", invoice.id);
  if (error) throw new Error(`The invoice could not be updated: ${error.message}`);
  return { recorded: true, paid: full };
}

/** Record a paid invoice Checkout. Also used by stripe-webhook. */
export async function completeInvoiceCheckout(admin: Admin, accountId: string, session: any) {
  const invoiceId = String(session.metadata?.rewash_invoice_id || "");
  if (!invoiceId || session.payment_status !== "paid") return { skipped: "not_paid" };
  const { data: invoice } = await admin.from("invoices").select("*,members(first_name,last_name)").eq("id", invoiceId).maybeSingle();
  if (!invoice) return { skipped: "unknown_invoice" };
  const { data: account } = await admin
    .from("payment_accounts")
    .select("organization_id")
    .eq("stripe_account_id", accountId)
    .maybeSingle();
  if (account?.organization_id !== invoice.organization_id) return { skipped: "other_company" };
  const cents = Number(session.amount_total || 0);
  const feeCents = Math.min(cents, Math.max(0, Math.round(Number(session.metadata?.rewash_card_fee_cents || 0))));
  const result = await recordInvoicePayment(admin, invoice, {
    cents,
    feeCents,
    method: "card",
    stripeAccountId: accountId,
    checkoutSessionId: session.id,
    paymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id,
  });
  if ((result as any).recorded)
    await notify(
      admin, invoice.organization_id, "payment_received",
      `${personName(invoice.members)} paid invoice #${invoice.number} (${formatMoney(cents)})`,
      null, "Invoices", invoice.member_id, `invoice_paid:${session.id}`,
    );
  return result;
}


// ---------------------------------------------------------------------------
// Deposits (one-time jobs booked from an estimate)

/**
 * Record a deposit paid on a job (card through Stripe, or cash/check by
 * hand). Before the job is invoiced it is kept on the job and credited when
 * the invoice is drafted; if the invoice already exists it is paid onto it.
 * Safe to call twice for the same Stripe payment.
 */
export async function recordJobDeposit(
  admin: Admin,
  job: any,
  p: { cents: number; feeCents?: number; method: "card" | "cash" | "check" | "other"; stripeAccountId?: string | null; checkoutSessionId?: string | null; paymentIntentId?: string | null; note?: string | null },
) {
  const key = p.paymentIntentId || p.checkoutSessionId || null;
  if (key) {
    const { data: seen } = await admin.from("payments").select("id").eq("stripe_invoice_id", key).maybeSingle();
    if (seen) return { duplicate: true };
  }
  const now = new Date().toISOString();
  const netCents = Math.max(0, p.cents - (p.feeCents || 0));
  const label = `Deposit for ${job.title || "one-time job"}`;
  const { data: invoice } = await admin.from("invoices").select("*").eq("job_id", job.id).neq("status", "void").maybeSingle();
  if (invoice) {
    // Already invoiced: the deposit is simply a payment on that invoice.
    const result: any = await recordInvoicePayment(admin, invoice, { ...p, jobId: job.id, label: `${label} (invoice #${invoice.number})` });
    if (result.duplicate) return result;
  } else {
    const { error } = await admin.from("payments").insert({
      organization_id: job.organization_id,
      member_id: job.member_id,
      job_id: job.id,
      stripe_account_id: p.stripeAccountId || null,
      stripe_invoice_id: key,
      kind: "other",
      method: p.method,
      amount: p.cents / 100,
      status: "paid",
      description: `${label}${p.feeCents ? ` · includes ${formatMoney(p.feeCents)} card fee` : ""}${p.note ? ` · ${p.note}` : ""}`,
      paid_at: now,
    });
    if (error) {
      if (error.code === "23505") return { duplicate: true };
      throw new Error(`The deposit could not be saved: ${error.message}`);
    }
  }
  const paid = toCents(job.deposit_paid) + netCents;
  const { error } = await admin
    .from("jobs")
    .update({ deposit_paid: paid / 100, deposit_paid_at: now, updated_at: now })
    .eq("id", job.id);
  if (error) throw new Error(`The job could not be updated: ${error.message}`);
  return { recorded: true, deposit_paid: paid / 100, fully_paid: paid >= toCents(job.deposit_due) };
}

/** Record a paid deposit Checkout. Also used by stripe-webhook. */
export async function completeDepositCheckout(admin: Admin, accountId: string, session: any) {
  const jobId = String(session.metadata?.rewash_job_deposit_id || "");
  if (!jobId || session.payment_status !== "paid") return { skipped: "not_paid" };
  const { data: job } = await admin.from("jobs").select("*,members(first_name,last_name)").eq("id", jobId).maybeSingle();
  if (!job) return { skipped: "unknown_job" };
  const { data: account } = await admin
    .from("payment_accounts")
    .select("organization_id")
    .eq("stripe_account_id", accountId)
    .maybeSingle();
  if (account?.organization_id !== job.organization_id) return { skipped: "other_company" };
  const cents = Number(session.amount_total || 0);
  const feeCents = Math.min(cents, Math.max(0, Math.round(Number(session.metadata?.rewash_card_fee_cents || 0))));
  const result: any = await recordJobDeposit(admin, job, {
    cents,
    feeCents,
    method: "card",
    stripeAccountId: accountId,
    checkoutSessionId: session.id,
    paymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id,
  });
  if (result.recorded)
    await notify(
      admin, job.organization_id, "payment_received",
      `${personName(job.members)} paid a ${formatMoney(cents - feeCents)} deposit for ${job.title}`,
      job.scheduled_start ? "It will be credited on the invoice." : "It will be credited on the invoice. Pick a day for the job in Schedule > Needs attention.",
      "Jobs", job.member_id, `deposit_paid:${session.id}`,
    );
  return result;
}
