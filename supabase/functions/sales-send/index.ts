// Estimates and invoices, for company staff.
//
// Actions (signed-in owners, admins and staff of the company):
//   send_estimate   { estimate_id, delivery: email|text|both|link, origin } -> { url, message }
//   approve_estimate{ estimate_id, option_id, optional_ids }  the customer said yes in person or by phone
//   send_invoice    { invoice_id, delivery, origin }           -> { url, message }
//   mark_paid       { invoice_id, method: cash|check|other, amount?, note? }
//   record_deposit  { job_id, method: cash|check|other, amount?, note? }  deposit paid by hand
// Called by the database when a job is completed and auto-send is on
// (x-rewash-cron-secret header):
//   auto_send_invoice { invoice_id }
//
// Deployed with --no-verify-jwt so the database can call it; every request is
// checked here (staff login or the internal secret).
import { crmLocked, LOCKED_MESSAGE } from "../_shared/crm-guard.ts";
import { orgTimeZone } from "../_shared/time-zone.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, cors, json } from "../_shared/messaging.ts";
import { companyUser, fail } from "../_shared/stripe.ts";
import { balanceCents, depositOwedCents, estimateProblem, formatMoney, toCents } from "../_shared/sales-math.mjs";
import {
  approveEstimate,
  deliverEstimate,
  deliverInvoice,
  issueEstimateLink,
  issueInvoiceLink,
  MEMBER_FIELDS,
  ORG_FIELDS,
  recordInvoicePayment,
  recordJobDeposit,
  smsNote,
  deliverJobStatus,
  todayEastern,
} from "../_shared/sales.ts";

const STAFF = ["owner", "admin", "staff"];

const summary = (out: { email?: any; sms?: any }, how: string, who: string) => {
  const parts: string[] = [];
  if (out.email) parts.push(out.email.ok ? `Emailed to ${who}.` : `Email failed: ${out.email.error}.`);
  if (how === "text" || how === "both") parts.push(smsNote(out.sms) || "Text not sent.");
  if (how === "link") parts.push("Link copied. Paste it into a text or email. Earlier links no longer work.");
  return parts.join(" ");
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = adminClient();
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
    const how = ["email", "text", "both", "link"].includes(body.delivery) ? String(body.delivery) : "both";

    // Database call: send a just-drafted invoice when the company turned on auto-send.
    if (action === "auto_send_invoice") {
      const supplied = req.headers.get("x-rewash-cron-secret") || "";
      const { data: secret } = await admin
        .from("internal_cron_secrets")
        .select("secret")
        .eq("key", "admin_notifications")
        .maybeSingle();
      if (!supplied || !secret?.secret || supplied !== secret.secret) return fail("Not allowed.", 403);
      const { data: invoice } = await admin
        .from("invoices")
        .select(`*,members!inner(${MEMBER_FIELDS}),organizations!inner(${ORG_FIELDS})`)
        .eq("id", String(body.invoice_id || ""))
        .maybeSingle();
      if (!invoice || invoice.status !== "draft") return json({ skipped: true });
      const { data: settings } = await admin
        .from("organization_sales_settings")
        .select("invoice_due_days")
        .eq("organization_id", invoice.organization_id)
        .maybeSingle();
      const link = await issueInvoiceLink(admin, invoice, invoice.organizations, "", settings?.invoice_due_days ?? 7);
      const out = await deliverInvoice(admin, invoice, invoice.organizations, invoice.members, link.url, "both", link.due);
      return json({ sent: true, email: out.email?.ok ?? false, sms: out.sms?.sent ?? false });
    }

    // Everything else is staff only.
    if (action === "send_estimate" || action === "approve_estimate") {
      const { data: estimate } = await admin
        .from("estimates")
        .select(`*,members!inner(${MEMBER_FIELDS}),organizations!inner(${ORG_FIELDS})`)
        .eq("id", String(body.estimate_id || ""))
        .maybeSingle();
      if (!estimate) return fail("Estimate not found.", 404);
      const who = await companyUser(admin, req, estimate.organization_id);
      if (!who) return fail("Please sign in again.", 401);
      if (await crmLocked(admin, who.organizationId, who.user)) return fail(LOCKED_MESSAGE, 402);
      if (!STAFF.includes(who.role)) return fail("You do not have access to this company.", 403);
      if (action === "approve_estimate") {
        const result = await approveEstimate(admin, estimate, {
          optionId: String(body.option_id || ""),
          optional: Array.isArray(body.optional_ids) ? body.optional_ids.map(String) : [],
          signer: `Approved by staff (${who.user.email || "admin"})`,
          byStaff: true,
          origin: String(body.origin || ""),
        });
        const deposit = (result as any).deposit_due_cents || 0;
        return json({
          ...result,
          message:
            result.kind === "plan"
              ? "Approved. The service plan agreement was created. Send it to the customer from Agreements so they can sign and add a card."
              : `Approved. The job is waiting for a date in Schedule > Needs attention.${deposit ? ` A ${formatMoney(deposit)} deposit is due: send the customer their estimate link to pay by card, or record cash or check on the job.` : ""}`,
        });
      }
      const problem = estimateProblem(estimate);
      if (problem) return fail(problem, 400);
      if (["approved", "declined"].includes(estimate.status))
        return fail(`This estimate was already ${estimate.status}. Duplicate it to send a new one.`, 409);
      // An expired estimate can't be approved, so don't send a link to it.
      if (estimate.valid_until && estimate.valid_until < todayEastern(await orgTimeZone(admin, estimate.organization_id)))
        return fail("This estimate's Good until date has passed. Move it to today or later, save, then send it.", 409);
      const url = await issueEstimateLink(admin, estimate, estimate.organizations, String(body.origin || ""));
      const requested = body.customer_requested_text
        ? { actorAuthUserId: who.user.id || null, note: `Staff (${who.user.email || "admin"}) confirmed the customer gave this number and asked for estimate #${estimate.number} by text.` }
        : null;
      const out = how === "link" ? {} : await deliverEstimate(admin, estimate, estimate.organizations, estimate.members, url, how, requested);
      if (how !== "link" && out.email && !out.email.ok && !(out.sms as any)?.sent)
        return json({ url, warning: true, message: `${summary(out, how, estimate.members.email)} Copy the link below and send it yourself.` });
      return json({ url, message: summary(out, how, estimate.members.email) || "Sent." });
    }

    if (action === "send_invoice" || action === "mark_paid") {
      const { data: invoice } = await admin
        .from("invoices")
        .select(`*,members!inner(${MEMBER_FIELDS}),organizations!inner(${ORG_FIELDS})`)
        .eq("id", String(body.invoice_id || ""))
        .maybeSingle();
      if (!invoice) return fail("Invoice not found.", 404);
      const who = await companyUser(admin, req, invoice.organization_id);
      if (!who) return fail("Please sign in again.", 401);
      if (await crmLocked(admin, who.organizationId, who.user)) return fail(LOCKED_MESSAGE, 402);
      if (!STAFF.includes(who.role)) return fail("You do not have access to this company.", 403);
      if (invoice.status === "void") return fail("This invoice was voided.", 409);

      if (action === "mark_paid") {
        if (invoice.status === "paid") return fail("This invoice is already paid.", 409);
        const method = ["cash", "check", "other"].includes(body.method) ? body.method : "cash";
        const owed = balanceCents(invoice);
        const cents = body.amount ? Math.min(owed, toCents(body.amount)) : owed;
        if (cents <= 0) return fail("Enter an amount above $0.", 400);
        const result = await recordInvoicePayment(admin, invoice, {
          cents,
          method,
          note: body.note ? String(body.note).slice(0, 200) : method === "check" ? "Check" : method === "cash" ? "Cash" : null,
        });
        return json({
          ...result,
          message: result.paid
            ? `Invoice #${invoice.number} marked paid (${formatMoney(cents)} ${method}).`
            : `${formatMoney(cents)} recorded. ${formatMoney(owed - cents)} is still owed.`,
        });
      }

      if (invoice.status === "paid") return fail("This invoice is already paid.", 409);
      if (toCents(invoice.total) <= 0) return fail("This invoice has nothing to pay.", 400);
      const { data: settings } = await admin
        .from("organization_sales_settings")
        .select("invoice_due_days")
        .eq("organization_id", invoice.organization_id)
        .maybeSingle();
      const link = await issueInvoiceLink(admin, invoice, invoice.organizations, String(body.origin || ""), settings?.invoice_due_days ?? 7);
      const requested = body.customer_requested_text
        ? { actorAuthUserId: who.user.id || null, note: `Staff (${who.user.email || "admin"}) confirmed the customer gave this number and asked for invoice #${invoice.number} by text.` }
        : null;
      const out = how === "link" ? {} : await deliverInvoice(admin, invoice, invoice.organizations, invoice.members, link.url, how, link.due, requested);
      if (how !== "link" && out.email && !out.email.ok && !(out.sms as any)?.sent)
        return json({ url: link.url, warning: true, message: `${summary(out, how, invoice.members.email)} Copy the link below and send it yourself.` });
      return json({ url: link.url, message: summary(out, how, invoice.members.email) || "Sent." });
    }

    // A deposit paid by cash, check or another way, recorded on the job.
    if (action === "record_deposit") {
      const { data: job } = await admin.from("jobs").select("*").eq("id", String(body.job_id || "")).maybeSingle();
      if (!job) return fail("Job not found.", 404);
      const who = await companyUser(admin, req, job.organization_id);
      if (!who) return fail("Please sign in again.", 401);
      if (await crmLocked(admin, who.organizationId, who.user)) return fail(LOCKED_MESSAGE, 402);
      if (!STAFF.includes(who.role)) return fail("You do not have access to this company.", 403);
      if (job.status === "cancelled") return fail("This job was cancelled.", 409);
      const { data: jobInvoice } = await admin.from("invoices").select("id").eq("job_id", job.id).neq("status", "void").limit(1).maybeSingle();
      if (jobInvoice) return fail("This job already has its invoice. Record the payment on the invoice instead (Mark paid).", 409);
      const owed = depositOwedCents(job);
      if (owed <= 0) return fail("There's no deposit owed on this job.", 409);
      const method = ["cash", "check", "other"].includes(body.method) ? body.method : "cash";
      const cents = body.amount ? Math.min(owed, toCents(body.amount)) : owed;
      if (cents <= 0) return fail("Enter an amount above $0.", 400);
      const result: any = await recordJobDeposit(admin, job, {
        cents,
        method,
        note: body.note ? String(body.note).slice(0, 200) : method === "check" ? "Check" : method === "cash" ? "Cash" : null,
      });
      return json({
        ...result,
        message: owed - cents > 0
          ? `${formatMoney(cents)} deposit recorded. ${formatMoney(owed - cents)} of the deposit is still owed.`
          : `Deposit of ${formatMoney(cents)} recorded (${method}). It will come off the invoice.`,
      });
    }

    // On my way / job done texts and emails for one-time jobs (office staff or the assigned tech).
    if (action === "job_status") {
      const status = body.status === "completed" ? "completed" : body.status === "on_the_way" ? "on_the_way" : "";
      if (!status) return fail("Unknown status.", 400);
      const { data: job } = await admin
        .from("jobs")
        .select(`*,properties(address_line1,city),members!inner(*),organizations!inner(${ORG_FIELDS})`)
        .eq("id", String(body.job_id || ""))
        .maybeSingle();
      if (!job) return fail("Job not found.", 404);
      const who = await companyUser(admin, req, job.organization_id);
      if (!who) return fail("Please sign in again.", 401);
      if (await crmLocked(admin, who.organizationId, who.user)) return fail(LOCKED_MESSAGE, 402);
      let techName: string | null = null;
      if (!STAFF.includes(who.role)) {
        const { data: tech } = await admin
          .from("technicians")
          .select("full_name")
          .eq("organization_id", job.organization_id)
          .eq("auth_user_id", who.user.id)
          .eq("active", true)
          .maybeSingle();
        const same = (a: unknown, b: unknown) => String(a || "").trim().toLowerCase() !== "" && String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
        if (!tech || !same(job.technician_name, tech.full_name)) return fail("This job is not assigned to you.", 403);
        techName = tech.full_name;
      }
      const out = await deliverJobStatus(admin, job, job.organizations, job.members, status, techName);
      const parts = [
        out.sms?.sent ? "Text sent." : smsNote(out.sms) || "",
        out.email?.ok ? "Email sent." : out.email?.error ? `Email failed: ${out.email.error}.` : "",
      ].filter(Boolean);
      return json({ ...out, message: parts.join(" ") || "Saved. The customer has no email or text on file." });
    }

    return fail("Unknown action.", 400);
  } catch (error) {
    console.error(error);
    return fail(error instanceof Error ? error.message : "Request failed.", 500);
  }
});
