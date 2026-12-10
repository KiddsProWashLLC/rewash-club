// Estimates and invoices: shared by sales-send (staff), sales-public (the
// customer's private links) and stripe-webhook (card payments).
import { type adminClient, sendTransactionalSms } from "./messaging.ts";
import {
  estimateProblem,
  formatMoney,
  fromCents,
  oneTimeTotals,
  planSchedule,
  planTotals,
  toCents,
} from "./sales-math.mjs";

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

export const todayEastern = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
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
  return `<!doctype html><html><body style="margin:0;background:#f3f7f8;font-family:Arial,sans-serif;color:#163f49"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:34px 16px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:590px;background:#fff;border-radius:20px;overflow:hidden;border:1px solid #dce7e9"><tr><td style="height:8px;background:${color}"></td></tr><tr><td style="padding:30px">${org.logo_url ? `<img src="${escape(org.logo_url)}" alt="${escape(org.name)}" style="display:block;max-width:150px;max-height:76px;margin-bottom:24px">` : `<div style="font-size:19px;font-weight:800;margin-bottom:24px">${escape(org.name)}</div>`}<div style="font-size:12px;font-weight:800;letter-spacing:.12em;color:${color};margin-bottom:10px">${escape(o.tag)}</div><h1 style="font-size:28px;line-height:1.15;margin:0 0 14px;color:#123e49">${escape(o.heading)}</h1><p style="font-size:16px;line-height:1.6;color:#60777d;margin:0 0 22px">${escape(o.intro)}</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f8f9;border-radius:14px;margin-bottom:24px"><tr><td style="padding:18px"><b style="display:block;font-size:15px;color:#244f59">${escape(o.boxTitle)}</b><span style="display:block;font-size:13px;color:#72868c;margin-top:6px">${escape(o.boxLine)}</span></td></tr></table><a href="${escape(o.url)}" style="display:inline-block;background:${color};color:#fff;text-decoration:none;border-radius:11px;padding:14px 20px;font-size:14px;font-weight:800">${escape(o.button)}</a><p style="font-size:12px;line-height:1.5;color:#91a0a5;margin:28px 0 0">${escape(o.footer)}</p></td></tr></table></td></tr></table></body></html>`;
}

/** Text the customer if they opted in and the company's texting is live. */
export async function textCustomer(admin: Admin, org: any, member: any, body: string, key: string) {
  try {
    return await sendTransactionalSms(admin, org.id, member, `${body} Reply STOP to opt out.`, key);
  } catch (error) {
    return { skipped: true, reason: error instanceof Error ? error.message : "text_failed" };
  }
}

export const smsNote = (sms: any) =>
  sms?.sent
    ? "Text sent."
    : sms?.reason === "consent_required"
      ? "No text: the customer hasn't agreed to texts."
      : sms?.reason === "missing_phone"
        ? "No text: no phone number on file."
        : sms?.reason === "messaging_not_active"
          ? "No text: company texting isn't set up yet."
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
  const valid = estimate.valid_until || addDays(todayEastern(), 30);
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

export async function deliverEstimate(admin: Admin, estimate: any, org: any, member: any, url: string, how: string) {
  const out: { email?: any; sms?: any } = {};
  const options = estimate.options || [];
  const from = estimateFromPrice(estimate);
  const plan = options.find((o: any) => o.kind === "plan");
  const line = [
    `${options.length} option${options.length === 1 ? "" : "s"}`,
    from ? `from ${formatMoney(from)}` : "",
    plan ? `service plan from ${formatMoney(planTotals(plan).monthlyCents)}/month` : "",
  ].filter(Boolean).join(" · ");
  if (how === "email" || how === "both") {
    if (!member.email) out.email = { ok: false, error: "No email on file." };
    else
      out.email = await sendEmail(
        org,
        member.email,
        `${org.name}: your estimate #${estimate.number}`,
        brandedEmail(org, {
          tag: "ESTIMATE READY",
          heading: "Your estimate is ready",
          intro: `Hi ${member.first_name || "there"}, here is your estimate from ${org.name}. Compare the options and approve the one you want. No account or login needed.`,
          boxTitle: `${estimate.title} · #${estimate.number}`,
          boxLine: line,
          button: "View estimate",
          url,
          footer: estimate.valid_until ? `Prices are good until ${longDay(estimate.valid_until)}.` : "",
        }),
      );
  }
  if (how === "text" || how === "both")
    out.sms = await textCustomer(admin, org, member, `${org.name}: Hi ${member.first_name || "there"}, your estimate is ready: ${url}`, `estimate:${estimate.id}:${Date.now()}`);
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
  if (!o.byStaff && estimate.valid_until && estimate.valid_until < todayEastern())
    throw new Error("This estimate has expired. Ask for an updated one.");
  const problem = estimateProblem(estimate);
  if (problem) throw new Error(problem);
  const option = (estimate.options || []).find((x: any) => x.id === o.optionId);
  if (!option) throw new Error("Pick one of the options.");
  const org: any = estimate.organizations,
    member: any = estimate.members;
  const now = new Date().toISOString();
  const optional = (option.items || []).filter((i: any) => i.optional && o.optional.includes(i.id)).map((i: any) => i.id);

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
      internal_notes: `From estimate #${estimate.number}${option.square_feet ? ` (${Number(option.square_feet).toLocaleString("en-US")} sq ft home)` : ""}. One-time value ${formatMoney(t.oneTimeYear)}/yr; customer saves ${formatMoney(t.savingsYear)}/yr.${t.prepayMonths ? ` First payment covers ${t.prepayMonths} months.` : ""}`,
      prepaid_months: t.prepayMonths,
    };
    const insertAgreement = (r: Record<string, unknown>) =>
      admin.from("service_agreements").insert(r).select("id,title").single();
    let { data: agreement, error } = await insertAgreement(row);
    // Before the home-size database update, the prepaid_months column is missing.
    if (error && /prepaid_months/.test(error.message || "")) {
      delete row.prepaid_months;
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
      `${option.name}: ${formatMoney(t.periodCents)} per ${t.frequency === "monthly" ? "month" : t.frequency === "quarterly" ? "quarter" : "year"}. They were sent on to sign the agreement and add a card.`,
      "Agreements", member.id, `estimate_approved:${estimate.id}`,
    );
    return { kind: "plan", agreement_id: agreement.id, agreement_url: `${appOrigin(org, o.origin)}/agreement?token=${encodeURIComponent(token)}` };
  }

  const t = oneTimeTotals(option, Number(estimate.tax_rate || 0), optional);
  const items = t.lines.map(({ cents: _c, optional: _o, ...rest }: any) => rest);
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
    `${option.name}. Pick a day for it in Schedule > Needs attention.`,
    "Schedule", member.id, `estimate_approved:${estimate.id}`,
  );
  return { kind: "one_time", job_id: job.id };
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
  if (!invoice.due_date) changes.due_date = addDays(todayEastern(), dueDays);
  const { error } = await admin.from("invoices").update(changes).eq("id", invoice.id);
  if (error) throw new Error(`The link could not be saved: ${error.message}`);
  return { url: `${appOrigin(org, origin)}/invoice?token=${encodeURIComponent(token)}`, due: (changes.due_date as string) || invoice.due_date };
}

export async function deliverInvoice(admin: Admin, invoice: any, org: any, member: any, url: string, how: string, due: string | null) {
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
    out.sms = await textCustomer(admin, org, member, `${org.name}: Hi ${member.first_name || "there"}, your invoice for ${amount} is ready: ${url}`, `invoice:${invoice.id}:${Date.now()}`);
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
  p: { cents: number; method: "card" | "cash" | "check" | "other"; stripeAccountId?: string | null; checkoutSessionId?: string | null; paymentIntentId?: string | null; note?: string | null; receiptUrl?: string | null },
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
    stripe_account_id: p.stripeAccountId || null,
    // Card payments: the Stripe payment id, so a repeat webhook is ignored.
    stripe_invoice_id: key,
    kind: "other",
    method: p.method,
    amount: p.cents / 100,
    status: "paid",
    description: `Invoice #${invoice.number}${p.note ? ` · ${p.note}` : ""}`,
    hosted_invoice_url: p.receiptUrl || null,
    paid_at: now,
  });
  if (payError) {
    if (payError.code === "23505") return { duplicate: true };
    throw new Error(`The payment could not be saved: ${payError.message}`);
  }
  const paid = toCents(invoice.amount_paid) + p.cents;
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
  const result = await recordInvoicePayment(admin, invoice, {
    cents,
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

