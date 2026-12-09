// Stripe Connect webhook: events from every company's connected account.
// Deployed with --no-verify-jwt (Stripe has no Supabase login); every request
// is checked against STRIPE_WEBHOOK_SECRET instead.
//
// Stripe Dashboard > Developers > Webhooks > Add endpoint
//   URL:    https://<project>.supabase.co/functions/v1/stripe-webhook
//   Listen: Events on Connected accounts
//   Events: checkout.session.completed (card setups and invoice payments), invoice.paid, invoice.payment_failed,
//           invoice.voided, customer.subscription.updated,
//           customer.subscription.deleted, account.updated
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, json } from "../_shared/messaging.ts";
import { billingStatusFromStripe } from "../_shared/billing-schedule.mjs";
import { completeInvoiceCheckout } from "../_shared/sales.ts";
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
    return json({ error: `Bad signature: ${error instanceof Error ? error.message : error}` }, 400);
  }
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
    return json({ error: error instanceof Error ? error.message : "Webhook failed." }, 500);
  }
});
