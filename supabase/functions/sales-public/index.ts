// The customer's private estimate and invoice links (no login).
// Deployed with --no-verify-jwt: the pages call it with only the publishable
// key. Every action needs the private token from the link.
//
//   estimate          { token }                                     -> page data (marks it viewed)
//   estimate_approve  { token, option_id, optional_ids, signer_name, origin }
//   estimate_decline  { token, reason }
//   invoice           { token }                                     -> page data (marks it viewed)
//   invoice_pay       { token, origin }                             -> { url } Stripe Checkout
//   invoice_confirm   { token, session_id }                         -> records the payment on return
//   estimate_deposit_pay     { token, origin }                      -> { url } Stripe Checkout for the deposit
//   estimate_deposit_confirm { token, session_id }                  -> records the deposit on return
import { orgTimeZone } from "../_shared/time-zone.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { recordMarketingOptIn } from "../_shared/marketing-consent.ts";
import { adminClient, cors, json } from "../_shared/messaging.ts";
import { fail, platformFeePercent, readyPaymentAccount, stripeClient, stripeConfigured } from "../_shared/stripe.ts";
import {
  balanceCents,
  cardFeeCents,
  cardFeePercent,
  cleanDeposit,
  depositOwedCents,
  invoiceCardFeePercent,
  isOneTimeCustomer,
} from "../_shared/sales-math.mjs";
import {
  appOrigin,
  approveEstimate,
  completeDepositCheckout,
  completeInvoiceCheckout,
  hashToken,
  MEMBER_FIELDS,
  notify,
  ORG_FIELDS,
  personName,
} from "../_shared/sales.ts";

const publicOrg = (o: any) => ({
  name: o.name,
  slug: o.slug,
  program_name: o.program_name,
  logo_url: o.logo_url,
  primary_color: o.primary_color,
  accent_color: o.accent_color,
  support_email: o.support_email,
});

/** The company's card fee settings and whether this person is a one-time customer. */
async function cardFeeContext(admin: any, orgId: string, memberId: string) {
  // select("*") so a company without the card-fee database update just gets no fee.
  const [{ data: settings }, { data: person }, { data: plans }] = await Promise.all([
    admin.from("organization_sales_settings").select("*").eq("organization_id", orgId).maybeSingle(),
    admin.from("members").select("*").eq("id", memberId).maybeSingle(),
    admin.from("service_agreements").select("id").eq("member_id", memberId).eq("status", "accepted").limit(1),
  ]);
  // Someone who signed a plan is a member, even if they started as a one-time customer.
  const onPlan = Array.isArray(plans) && plans.length > 0;
  return { settings, person: onPlan ? { ...(person || {}), customer_type: "member" } : person };
}

/**
 * True when the person opening the link is signed in as this company's staff
 * (or a platform owner): their views and previews never count as the
 * customer's "Viewed".
 */
async function isStaffViewer(admin: any, req: Request, organizationId: string, body?: any) {
  // A phone or browser where someone from this company has signed in before
  // (set by the app), even if they're signed out now. Faking it only hides
  // a "Viewed" mark, so it needs no proof.
  if (Array.isArray(body?.staff_device) && body.staff_device.includes(organizationId)) return true;
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token || token === Deno.env.get("SUPABASE_ANON_KEY")) return false;
  try {
    const { data } = await admin.auth.getUser(token);
    const user = data?.user;
    if (!user) return false;
    if (user.app_metadata?.platform_role === "owner") return true;
    const { data: staff } = await admin
      .from("organization_users")
      .select("role")
      .eq("auth_user_id", user.id)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (staff) return true;
    const { data: tech } = await admin.from("technicians").select("id").eq("auth_user_id", user.id).eq("organization_id", organizationId).maybeSingle();
    return Boolean(tech);
  } catch {
    return false;
  }
}

/** A document's terms: its own, or the company default when it has none set. */
async function termsFor(admin: any, organizationId: string, own: unknown, key: "estimate_terms" | "invoice_terms") {
  if (typeof own === "string") return own.trim() || null;
  const { data } = await admin.from("organization_sales_settings").select("*").eq("organization_id", organizationId).maybeSingle();
  return String(data?.[key] || "").trim() || null;
}

/** The deposit on the job an approved estimate created (null when there is none). */
async function depositState(admin: any, estimate: any) {
  if (!estimate.job_id) return null;
  // select("*") so a company without the deposits database update just has no deposit.
  const { data: job } = await admin.from("jobs").select("*").eq("id", estimate.job_id).maybeSingle();
  if (!job || !(Number(job.deposit_due) > 0) || job.status === "cancelled") return null;
  // Once the job is invoiced, payment is taken on the invoice. A deposit paid
  // after that would be charged on top of what the invoice already collected.
  const { data: invoice } = await admin.from("invoices").select("id").eq("job_id", job.id).neq("status", "void").limit(1).maybeSingle();
  if (invoice && !(Number(job.deposit_paid) > 0)) return null;
  if (invoice) return { job, due: Number(job.deposit_due), paid: Number(job.deposit_paid || 0), owedCents: 0 };
  return { job, due: Number(job.deposit_due), paid: Number(job.deposit_paid || 0), owedCents: depositOwedCents(job) };
}

async function findByToken(admin: any, table: "estimates" | "invoices", token: string) {
  if (!token || token.length < 40) return null;
  const hash = await hashToken(token);
  const lookup = (column: string) =>
    admin
      .from(table)
      .select(
        `*,members!inner(${MEMBER_FIELDS}),organizations!inner(${ORG_FIELDS})${table === "estimates" ? ",properties(address_line1,city,state)" : ""}`,
      )
      .eq(column, hash)
      .maybeSingle();
  const { data } = await lookup("public_token_hash");
  if (data) return data;
  // The link in the latest automatic follow-up (sales-followups). Before the
  // follow-ups database update the column is missing and this finds nothing.
  const { data: fromReminder } = await lookup("reminder_token_hash");
  return fromReminder || null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = adminClient();
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
    const token = String(body.token || "");

    if (action.startsWith("estimate")) {
      const estimate: any = await findByToken(admin, "estimates", token);
      if (!estimate) return fail("This estimate link is invalid or has been replaced. Ask for a new one.", 404);
      if (estimate.public_token_expires_at && new Date(estimate.public_token_expires_at) < new Date())
        return fail("This estimate link has expired. Ask for an updated estimate.", 410);
      const org = estimate.organizations,
        member = estimate.members;

      if (action === "estimate") {
        const { data: pref } = await admin
          .from("customer_communication_preferences")
          .select("*")
          .eq("member_id", member.id)
          .maybeSingle();
        const digits = String(member.phone || "").replace(/\D/g, "");
        if (estimate.status === "sent" && !(await isStaffViewer(admin, req, org.id, body))) {
          await admin.from("estimates").update({ status: "viewed", viewed_at: new Date().toISOString() }).eq("id", estimate.id);
          await notify(admin, org.id, "estimate_viewed", `${personName(member)} opened estimate #${estimate.number}`, null, "Estimates", member.id, `estimate_viewed:${estimate.id}`);
          estimate.status = "viewed";
        }
        const feeCtx = await cardFeeContext(admin, org.id, member.id);
        const deposit = await depositState(admin, estimate);
        const account = deposit?.owedCents && stripeConfigured() ? await readyPaymentAccount(admin, org.id) : null;
        return json({
          organization: { ...publicOrg(org), time_zone: await orgTimeZone(admin, org.id) },
          // The deposit due on the job this estimate booked (after approval).
          deposit: deposit
            ? { due: deposit.due, paid: deposit.paid, owed: deposit.owedCents / 100, can_pay_by_card: Boolean(account?.charges_enabled) }
            : null,
          // One-time work paid by card adds this percent; plans never do.
          card_fee_percent: isOneTimeCustomer(feeCtx.person) ? cardFeePercent(feeCtx.settings) : 0,
          customer: {
            first_name: member.first_name,
            last_name: member.last_name,
            // Only the last 4 digits, for the optional "text me job updates" box.
            phone_last4: digits.length >= 10 ? digits.slice(-4) : null,
            sms_status: pref?.sms_consent_status || "unknown",
            // For the optional, unchecked "deals" boxes (hidden once they're in).
            marketing_sms_status: pref?.marketing_sms_status || "not_asked",
            marketing_email_status: pref?.marketing_email_status || "not_subscribed",
            has_email: Boolean(member.email),
          },
          property: estimate.properties || null,
          estimate: {
            number: estimate.number,
            title: estimate.title,
            status: estimate.status,
            options: estimate.options || [],
            tax_rate: Number(estimate.tax_rate || 0),
            message: estimate.message,
            terms: await termsFor(admin, org.id, estimate.terms, "estimate_terms"),
            valid_until: estimate.valid_until,
            sent_at: estimate.sent_at,
            approved_at: estimate.approved_at,
            declined_at: estimate.declined_at,
            chosen_option_id: estimate.chosen_option_id,
            chosen_optional: estimate.chosen_optional || [],
            chosen_kind: estimate.chosen_kind,
            has_plan_agreement: Boolean(estimate.agreement_id),
            ...cleanDeposit(estimate),
          },
        });
      }

      if (action === "estimate_deposit_pay" || action === "estimate_deposit_confirm") {
        const deposit = await depositState(admin, estimate);
        if (!deposit) return fail("There's no deposit to pay on this estimate.", 409);
        const account = stripeConfigured() ? await readyPaymentAccount(admin, org.id) : null;
        if (!account?.charges_enabled) return fail(`${org.name} isn't taking card payments online yet. Contact them to pay the deposit.`, 409);
        if (action === "estimate_deposit_confirm") {
          const sessionId = String(body.session_id || "");
          if (!sessionId.startsWith("cs_")) return fail("Missing payment session.", 400);
          const session: any = await stripeClient().checkout.sessions.retrieve(sessionId, {}, { stripeAccount: account.stripe_account_id });
          if (session.metadata?.rewash_job_deposit_id !== deposit.job.id) return fail("That payment belongs to a different job.", 403);
          if (session.payment_status !== "paid") return json({ paid: false });
          const result = await completeDepositCheckout(admin, account.stripe_account_id, session);
          return json({ paid: true, ...result });
        }
        const owed = deposit.owedCents;
        if (owed <= 0) return fail("Your deposit is already paid. Thank you!", 409);
        const feeCtx = await cardFeeContext(admin, org.id, member.id);
        // Same rule as invoices: one-time customers pay the card fee, plan members never do.
        const feePercent = invoiceCardFeePercent(feeCtx.settings, { agreement_id: null }, feeCtx.person);
        const cardFee = cardFeeCents(owed, feePercent);
        const back = `${appOrigin(org, String(body.origin || ""))}/estimate?token=${encodeURIComponent(token)}`;
        const fee = platformFeePercent();
        const session = await stripeClient().checkout.sessions.create(
          {
            mode: "payment",
            allowed_payment_method_types: ["card"],
            customer_email: member.email || undefined,
            line_items: [
              {
                quantity: 1,
                price_data: {
                  currency: "usd",
                  unit_amount: owed,
                  product_data: {
                    name: `${org.name}: deposit for ${deposit.job.title}`,
                    description: `Estimate #${estimate.number}. Comes off your final invoice.`,
                  },
                },
              },
              ...(cardFee
                ? [
                    {
                      quantity: 1,
                      price_data: {
                        currency: "usd",
                        unit_amount: cardFee,
                        product_data: { name: `Card processing fee (${feePercent}%)`, description: "Pay by cash or check to skip this fee." },
                      },
                    },
                  ]
                : []),
            ],
            payment_intent_data: {
              description: `${org.name} deposit, estimate #${estimate.number}`,
              metadata: { rewash_job_deposit_id: deposit.job.id, rewash_card_fee_cents: String(cardFee) },
              ...(fee ? { application_fee_amount: Math.round((owed * fee) / 100) } : {}),
            },
            metadata: { rewash_job_deposit_id: deposit.job.id, organization_id: org.id, rewash_card_fee_cents: String(cardFee) },
            success_url: `${back}&deposit=done&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${back}&deposit=cancelled`,
          },
          { stripeAccount: account.stripe_account_id },
        );
        return json({ url: session.url });
      }

      if (action === "estimate_approve") {
        const signer = String(body.signer_name || "").trim().slice(0, 120);
        if (signer.length < 2) return fail("Type your full name to approve.", 400);
        const result = await approveEstimate(admin, estimate, {
          optionId: String(body.option_id || ""),
          optional: Array.isArray(body.optional_ids) ? body.optional_ids.map(String) : [],
          signer,
          byStaff: false,
          origin: String(body.origin || ""),
        });
        // Optional, unchecked box on the approval form: texts about this work.
        const digits = String(member.phone || "").replace(/\D/g, "");
        if (body.sms_opt_in === true && digits.length >= 10) {
          const now = new Date().toISOString();
          await admin.from("customer_communication_preferences").upsert(
            {
              member_id: member.id,
              organization_id: org.id,
              normalized_phone: `+1${digits.slice(-10)}`,
              sms_consent_status: "opted_in",
              consent_source: "estimate_web_form",
              consent_note: `Optional unchecked SMS box ticked by ${signer} when approving estimate #${estimate.number}.`,
              consent_captured_at: now,
              opted_out_at: null,
              updated_at: now,
            },
            { onConflict: "member_id" },
          );
        }
        // Optional, unchecked boxes: occasional deals by text and by email.
        await recordMarketingOptIn(admin, member, org.id, {
          sms: body.marketing_sms_opt_in === true,
          email: body.marketing_email_opt_in === true,
          source: "estimate_web_form",
          note: `Ticked the optional deals box when ${signer} approved estimate #${estimate.number}.`,
        });
        if ((result as any).deposit_due_cents > 0) {
          const account = stripeConfigured() ? await readyPaymentAccount(admin, org.id) : null;
          return json({ ...result, deposit_can_pay_by_card: Boolean(account?.charges_enabled) });
        }
        return json(result);
      }

      if (action === "estimate_decline") {
        if (["approved", "declined"].includes(estimate.status)) return fail(`This estimate was already ${estimate.status}.`, 409);
        const reason = String(body.reason || "").trim().slice(0, 1000) || null;
        await admin
          .from("estimates")
          .update({ status: "declined", declined_at: new Date().toISOString(), decline_reason: reason })
          .eq("id", estimate.id);
        await notify(
          admin, org.id, "estimate_declined",
          `${personName(member)} declined estimate #${estimate.number}`,
          reason ? `Reason: ${reason}` : null,
          "Estimates", member.id, `estimate_declined:${estimate.id}`,
        );
        return json({ declined: true });
      }
      return fail("Unknown action.", 400);
    }

    if (action.startsWith("invoice")) {
      const invoice: any = await findByToken(admin, "invoices", token);
      if (!invoice) return fail("This invoice link is invalid or has been replaced. Ask for a new one.", 404);
      if (invoice.status === "void") return fail("This invoice was cancelled. Nothing is owed on it.", 410);
      const org = invoice.organizations,
        member = invoice.members;
      const account = stripeConfigured() ? await readyPaymentAccount(admin, org.id) : null;
      const feeCtx = await cardFeeContext(admin, org.id, member.id);
      const feePercent = invoiceCardFeePercent(feeCtx.settings, invoice, feeCtx.person);

      if (action === "invoice") {
        if (invoice.status === "sent" && !(await isStaffViewer(admin, req, org.id, body))) {
          await admin.from("invoices").update({ status: "viewed", viewed_at: new Date().toISOString() }).eq("id", invoice.id);
          invoice.status = "viewed";
        }
        return json({
          organization: { ...publicOrg(org), time_zone: await orgTimeZone(admin, org.id) },
          customer: { first_name: member.first_name, last_name: member.last_name },
          invoice: {
            number: invoice.number,
            title: invoice.title,
            status: invoice.status,
            items: invoice.items || [],
            discount: Number(invoice.discount || 0),
            tax_rate: Number(invoice.tax_rate || 0),
            subtotal: Number(invoice.subtotal || 0),
            tax: Number(invoice.tax || 0),
            total: Number(invoice.total || 0),
            amount_paid: Number(invoice.amount_paid || 0),
            deposit_applied: Number(invoice.deposit_applied || 0),
            issued_on: invoice.issued_on,
            due_date: invoice.due_date,
            message: invoice.message,
            terms: await termsFor(admin, org.id, invoice.terms, "invoice_terms"),
            paid_at: invoice.paid_at,
            paid_method: invoice.paid_method,
          },
          can_pay_by_card: Boolean(account?.charges_enabled),
          card_fee_percent: feePercent,
          card_fee: cardFeeCents(balanceCents(invoice), feePercent) / 100,
        });
      }

      if (action === "invoice_pay") {
        if (invoice.status === "paid") return fail("This invoice is already paid. Thank you!", 409);
        if (!account?.charges_enabled)
          return fail(`${org.name} isn't taking card payments online yet. Contact them to pay.`, 409);
        const owed = balanceCents(invoice);
        if (owed <= 0) return fail("Nothing is owed on this invoice.", 409);
        const back = `${appOrigin(org, String(body.origin || ""))}/invoice?token=${encodeURIComponent(token)}`;
        const fee = platformFeePercent();
        const cardFee = cardFeeCents(owed, feePercent);
        // Only one open card page per invoice: a page opened earlier (another
        // tab, or the link opened twice) is closed, so the invoice can't be
        // paid twice.
        if (invoice.stripe_checkout_session_id) {
          try {
            const old = await stripeClient().checkout.sessions.retrieve(invoice.stripe_checkout_session_id, { stripeAccount: account.stripe_account_id });
            if (old.status === "open") await stripeClient().checkout.sessions.expire(old.id, {}, { stripeAccount: account.stripe_account_id });
            if (old.status === "complete") {
              // Paid a moment ago and not recorded yet: don't open a second page.
              const key = String(old.payment_intent || old.id);
              const { data: seen } = await admin.from("payments").select("id").in("stripe_invoice_id", [key, old.id]).limit(1).maybeSingle();
              if (!seen) return fail("A card payment for this invoice just went through. Refresh the page in a minute.", 409);
            }
          } catch (expireError) {
            console.warn("Earlier checkout not closed", expireError instanceof Error ? expireError.message : expireError);
          }
        }
        const session = await stripeClient().checkout.sessions.create(
          {
            mode: "payment",
            allowed_payment_method_types: ["card"],
            customer_email: member.email || undefined,
            line_items: [
              {
                quantity: 1,
                price_data: {
                  currency: "usd",
                  unit_amount: owed,
                  product_data: { name: `${org.name}: invoice #${invoice.number}`, description: String(invoice.title || "").slice(0, 300) || undefined },
                },
              },
              ...(cardFee
                ? [
                    {
                      quantity: 1,
                      price_data: {
                        currency: "usd",
                        unit_amount: cardFee,
                        product_data: { name: `Card processing fee (${feePercent}%)`, description: "Pay by cash or check to skip this fee." },
                      },
                    },
                  ]
                : []),
            ],
            payment_intent_data: {
              description: `${org.name} invoice #${invoice.number}`,
              metadata: { rewash_invoice_id: invoice.id, rewash_card_fee_cents: String(cardFee) },
              ...(fee ? { application_fee_amount: Math.round((owed * fee) / 100) } : {}),
            },
            metadata: { rewash_invoice_id: invoice.id, organization_id: org.id, rewash_card_fee_cents: String(cardFee) },
            success_url: `${back}&payment=done&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${back}&payment=cancelled`,
          },
          { stripeAccount: account.stripe_account_id },
        );
        await admin.from("invoices").update({ stripe_checkout_session_id: session.id }).eq("id", invoice.id);
        return json({ url: session.url });
      }

      if (action === "invoice_confirm") {
        const sessionId = String(body.session_id || "");
        if (!sessionId.startsWith("cs_") || !account) return fail("Missing payment session.", 400);
        const session: any = await stripeClient().checkout.sessions.retrieve(sessionId, {}, { stripeAccount: account.stripe_account_id });
        if (session.metadata?.rewash_invoice_id !== invoice.id) return fail("That payment belongs to a different invoice.", 403);
        if (session.payment_status !== "paid") return json({ paid: false });
        const result = await completeInvoiceCheckout(admin, account.stripe_account_id, session);
        return json({ paid: true, ...result });
      }
      return fail("Unknown action.", 400);
    }

    return fail("Unknown action.", 400);
  } catch (error) {
    console.error(error);
    return fail(error instanceof Error ? error.message : "Request failed.", 500);
  }
});
