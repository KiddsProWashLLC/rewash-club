// Stripe Connect webhook: events from every company's connected account.
// Deployed with --no-verify-jwt (Stripe has no Supabase login); every request
// is checked against STRIPE_WEBHOOK_SECRET instead.
//
// Stripe Dashboard > Developers > Webhooks > Add endpoint
//   URL:    https://<project>.supabase.co/functions/v1/stripe-webhook
//   Listen: Events on Connected accounts
//   Events: checkout.session.completed (card setups, invoice payments and deposits), invoice.paid, invoice.payment_failed,
//           invoice.voided, customer.subscription.updated,
//           customer.subscription.deleted, account.updated, charge.refunded
//
// Test mode and live mode each need their own endpoint and signing secret.
// Events from the other mode are ignored, so a leftover test endpoint can
// never touch live data.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, json } from "../_shared/messaging.ts";
import { billingStatusFromStripe } from "../_shared/billing-schedule.mjs";
import { completeDepositCheckout, completeInvoiceCheckout } from "../_shared/sales.ts";
import {
  type Admin,
  completeCardSetup,
  dollarsText,
  memberLabel,
  nextPaymentOn,
  notifyCompany,
  refreshAccount,
  Stripe,
  stripeClient,
  stripeLivemode,
} from "../_shared/stripe.ts";

const cryptoProvider = Stripe.createSubtleCryptoProvider();

async function billingFor(admin: Admin, accountId: string, customerId: string | null, agreementId?: string | null) {
  let query = admin
    .from("agreement_billing")
    .select("*,members(first_name,last_name),service_agreements(title)")
    .eq("stripe_account_id", accountId);
  query = agreementId ? query.eq("agreement_id", agreementId) : query.eq("stripe_customer_id", customerId || "");
  const { data } = await query.limit(1).maybeSingle();
  return data;
}

async function recordInvoice(admin: Admin, accountId: string, invoice: any, outcome: "paid" | "failed" | "void") {
  const customerId = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
  const agreementId =
    invoice.metadata?.agreement_id || invoice.parent?.subscription_details?.metadata?.agreement_id || null;
  const billing: any = await billingFor(admin, accountId, customerId, agreementId);
  if (!billing) return { skipped: "unknown_customer" };
  const cents = outcome === "paid" ? invoice.amount_paid : invoice.amount_due;
  if (!cents) return { skipped: "zero_amount" }; // e.g. the $0 invoice when a plan starts later
  const kind = invoice.metadata?.kind === "setup" ? "setup" : invoice.parent?.subscription_details ? "recurring" : "other";
  const paidAt = invoice.status_transitions?.paid_at
    ? new Date(invoice.status_transitions.paid_at * 1000).toISOString()
    : outcome === "paid"
      ? new Date().toISOString()
      : null;
  const { error } = await admin.from("payments").upsert(
    {
      organization_id: billing.organization_id,
      member_id: billing.member_id,
      agreement_id: billing.agreement_id,
      stripe_account_id: accountId,
      stripe_invoice_id: invoice.id,
      kind,
      amount: cents / 100,
      currency: invoice.currency || "usd",
      status: outcome,
      description:
        kind === "setup"
          ? "First payment"
          : kind === "recurring"
            ? `${billing.service_agreements?.title || "Service plan"} payment`
            : invoice.description || "Payment",
      failure_message:
        outcome === "failed"
          ? invoice.last_finalization_error?.message || "The card was declined or couldn't be charged."
          : null,
      hosted_invoice_url: invoice.hosted_invoice_url || null,
      paid_at: paidAt,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "stripe_invoice_id" },
  );
  if (error) throw new Error(`payment not saved: ${error.message}`);
  const name = memberLabel(billing.members);
  if (outcome === "paid") {
    if (billing.status === "past_due")
      await admin.from("agreement_billing").update({ status: "active", last_error: null, updated_at: new Date().toISOString() }).eq("agreement_id", billing.agreement_id);
    await notifyCompany(admin, billing.organization_id, "payment_received", `${name} paid ${dollarsText(cents)}`, kind === "setup" ? "First payment for their plan." : null, billing.member_id, `payment_received:${invoice.id}`);
  } else if (outcome === "failed") {
    await admin.from("agreement_billing").update({ status: "past_due", last_error: "Last payment failed.", updated_at: new Date().toISOString() }).eq("agreement_id", billing.agreement_id);
    await notifyCompany(
      admin,
      billing.organization_id,
      "payment_failed",
      `${name}'s payment of ${dollarsText(cents)} failed`,
      "Stripe will retry the card. They can add a new card from their portal, or you can send them a card link from the agreement.",
      billing.member_id,
      `payment_failed:${invoice.id}:${invoice.attempt_count || 1}`,
    );
  }
  return { recorded: outcome };
}

/**
 * A charge was refunded in Stripe (fully or in part). Lower the saved payment
 * to what the company kept, mark it refunded when nothing is left, and take
 * the refund off a one-time invoice's paid amount. Safe to run twice.
 */
async function recordRefund(admin: Admin, accountId: string, charge: any) {
  const paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!paymentIntentId) return { skipped: "no_payment_intent" };
  const find = async (key: string) => {
    const { data } = await admin
      .from("payments")
      .select("*")
      .eq("stripe_account_id", accountId)
      .eq("stripe_invoice_id", key)
      .maybeSingle();
    return data;
  };
  // One-time invoices are saved by payment id; plan payments by Stripe invoice id.
  let row: any = await find(paymentIntentId);
  if (!row) {
    const list: any = await stripeClient()
      .invoicePayments.list(
        { payment: { type: "payment_intent", payment_intent: paymentIntentId }, limit: 1 } as any,
        { stripeAccount: accountId },
      )
      .catch(() => null);
    const invoice = list?.data?.[0]?.invoice;
    const invoiceId = typeof invoice === "string" ? invoice : invoice?.id;
    if (invoiceId) row = await find(invoiceId);
  }
  if (!row) return { skipped: "unknown_payment" };

  const chargedCents = Number(charge.amount_captured ?? charge.amount ?? 0);
  const refundedCents = Number(charge.amount_refunded || 0);
  const keptCents = Math.max(0, chargedCents - refundedCents);
  const savedCents = Math.round(Number(row.amount || 0) * 100);
  if (row.status === "refunded" || keptCents >= savedCents) return { skipped: "already_recorded" };
  const newlyRefunded = savedCents - keptCents;
  const baseDescription = String(row.description || "Payment").replace(/ \(refunded \$[0-9.,]+\)$/, "");
  const { error } = await admin
    .from("payments")
    .update({
      amount: keptCents / 100,
      status: keptCents === 0 ? "refunded" : row.status,
      description: `${baseDescription} (refunded ${dollarsText(refundedCents)})`,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  if (error) throw new Error(`refund not saved: ${error.message}`);

  // The card fee was never credited to the invoice or the deposit, so only the
  // invoice share of the refund comes off what they've paid.
  const feeMatch = baseDescription.match(/includes \$([0-9,]+(?:\.[0-9]{1,2})?) card fee/);
  const feeCents = feeMatch ? Math.round(Number(feeMatch[1].replace(/,/g, "")) * 100) : 0;
  const netRefunded =
    feeCents > 0 && chargedCents > feeCents ? Math.round((newlyRefunded * (chargedCents - feeCents)) / chargedCents) : newlyRefunded;

  // A deposit: take the refund off what the job has paid (also once it was
  // credited on the job's invoice, so the estimate page stops saying "paid").
  let depositRefunded = 0;
  if (row.job_id) {
    const { data: job } = await admin.from("jobs").select("id,deposit_paid").eq("id", row.job_id).maybeSingle();
    if (job) {
      const before = Math.round(Number(job.deposit_paid || 0) * 100);
      const after = Math.max(0, before - netRefunded);
      depositRefunded = before - after;
      await admin.from("jobs").update({ deposit_paid: after / 100 }).eq("id", job.id);
    }
  }

  if (row.invoice_id) {
    const { data: invoice } = await admin
      .from("invoices")
      .select("id,status,total,amount_paid,deposit_applied")
      .eq("id", row.invoice_id)
      .maybeSingle();
    if (invoice) {
      const paidCents = Math.max(0, Math.round(Number(invoice.amount_paid || 0) * 100) - netRefunded);
      const stillPaid = paidCents >= Math.round(Number(invoice.total || 0) * 100);
      const applied = Math.round(Number(invoice.deposit_applied || 0) * 100);
      await admin
        .from("invoices")
        .update({
          amount_paid: paidCents / 100,
          ...(depositRefunded && applied ? { deposit_applied: Math.max(0, applied - depositRefunded) / 100 } : {}),
          ...(invoice.status === "paid" && !stillPaid ? { status: "sent", paid_at: null, paid_method: null } : {}),
        })
        .eq("id", invoice.id);
    }
  }

  const { data: member } = row.member_id
    ? await admin.from("members").select("first_name,last_name").eq("id", row.member_id).maybeSingle()
    : { data: null };
  await notifyCompany(
    admin,
    row.organization_id,
    "payment_refunded",
    `${memberLabel(member)} was refunded ${dollarsText(newlyRefunded)}`,
    keptCents === 0 ? "The whole payment was refunded." : `${dollarsText(keptCents)} of the payment is kept.`,
    row.member_id,
    `payment_refunded:${charge.id}:${refundedCents}`,
    row.invoice_id || row.job_id ? "Invoices" : "Agreements",
  );
  return { refunded_cents: newlyRefunded, kept_cents: keptCents };
}

async function syncSubscription(admin: Admin, accountId: string, subscription: any) {
  const agreementId = subscription.metadata?.agreement_id;
  if (!agreementId) return { skipped: "not_a_rewash_subscription" };
  const billing: any = await billingFor(admin, accountId, null, agreementId);
  if (!billing || billing.stripe_subscription_id !== subscription.id) return { skipped: "unknown_subscription" };
  const status = billingStatusFromStripe(subscription.status);
  await admin
    .from("agreement_billing")
    .update({
      status,
      next_payment_on: nextPaymentOn(subscription),
      ...(status === "canceled" && !billing.canceled_at ? { canceled_at: new Date().toISOString() } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("agreement_id", agreementId);
  if (status === "canceled" && billing.status !== "canceled")
    await notifyCompany(
      admin,
      billing.organization_id,
      "billing_canceled",
      `${memberLabel(billing.members)}'s billing stopped`,
      "Their Stripe subscription was canceled, so they won't be charged again.",
      billing.member_id,
      `billing_canceled:${subscription.id}`,
    );
  return { synced: status };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const secret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!secret) return json({ error: "Webhook secret not set." }, 500);
  const payload = await req.text();
  let event: any;
  try {
    event = await stripeClient().webhooks.constructEventAsync(
      payload,
      req.headers.get("stripe-signature") || "",
      secret,
      undefined,
      cryptoProvider,
    );
  } catch (error) {
    console.error("stripe-webhook signature check failed", error instanceof Error ? error.message : error);
    return json({ error: "Bad signature." }, 400);
  }
  // A test-mode event can never change live data (and the other way round).
  if (Boolean(event.livemode) !== stripeLivemode()) return json({ ignored: "other_mode" });
  const admin = adminClient();
  const accountId = String(event.account || "");
  // Only events from connected accounts are ours.
  if (!accountId) return json({ ignored: "platform_event" });
  const { error: seenError } = await admin
    .from("stripe_webhook_events")
    .insert({ id: event.id, type: event.type, account: accountId });
  if (seenError?.code === "23505") return json({ duplicate: true });

  try {
    const object: any = event.data?.object;
    let result: unknown = { ignored: event.type };
    switch (event.type) {
      case "checkout.session.completed":
        result =
          object.mode === "payment" && object.metadata?.rewash_invoice_id
            ? await completeInvoiceCheckout(admin, accountId, object)
            : object.mode === "payment" && object.metadata?.rewash_job_deposit_id
              ? await completeDepositCheckout(admin, accountId, object)
              : await completeCardSetup(admin, accountId, object.id);
        break;
      case "invoice.paid":
        result = await recordInvoice(admin, accountId, object, "paid");
        break;
      case "invoice.payment_failed":
        result = await recordInvoice(admin, accountId, object, "failed");
        break;
      case "invoice.voided":
        await admin.from("payments").update({ status: "void", updated_at: new Date().toISOString() }).eq("stripe_invoice_id", object.id);
        result = { voided: true };
        break;
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        result = await syncSubscription(admin, accountId, object);
        break;
      case "charge.refunded":
        result = await recordRefund(admin, accountId, object);
        break;
      case "account.updated": {
        const { data } = await admin
          .from("payment_accounts")
          .select("organization_id")
          .eq("stripe_account_id", accountId)
          .maybeSingle();
        if (data) await refreshAccount(admin, data.organization_id, accountId);
        result = { refreshed: Boolean(data) };
        break;
      }
    }
    return json({ received: true, result });
  } catch (error) {
    console.error(event.type, error);
    // Let Stripe retry: forget that we saw it.
    await admin.from("stripe_webhook_events").delete().eq("id", event.id);
    return json({ error: "Webhook failed." }, 500);
  }
});
