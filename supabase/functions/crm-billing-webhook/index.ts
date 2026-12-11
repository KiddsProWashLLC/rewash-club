// Stripe webhook for ReWash Club's own CRM subscriptions (platform account).
// Deployed with --no-verify-jwt (Stripe has no Supabase login); every request
// is checked against STRIPE_CRM_WEBHOOK_SECRET instead.
//
// Stripe Dashboard > Developers > Webhooks > Add destination
//   Events from: Your account (not Connected accounts)
//   URL:    https://<project>.supabase.co/functions/v1/crm-billing-webhook
//   Events: checkout.session.completed, customer.subscription.created,
//           customer.subscription.updated, customer.subscription.deleted,
//           customer.subscription.trial_will_end, invoice.paid,
//           invoice.payment_failed
//
// The same events also carry the Text marketing add-on (its own subscription,
// metadata.kind "rewash_text_addon") and text packs (one-time checkouts,
// metadata.kind "rewash_text_pack"). Those are routed by kind and never
// touch the CRM plan row.
//
// Test mode and live mode each need their own endpoint and signing secret.
// Events from the other mode are ignored.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, json } from "../_shared/messaging.ts";
import { type Admin, Stripe, stripeClient, stripeLivemode } from "../_shared/stripe.ts";
import { syncCrmSubscription } from "../_shared/crm-billing.ts";
import { creditTextPack, isTextAddon, isTextPack, syncTextAddon } from "../_shared/text-addon-billing.ts";

const cryptoProvider = Stripe.createSubtleCryptoProvider();

const isCrm = (object: any) => object?.metadata?.kind === "rewash_crm";

async function orgForCustomer(admin: Admin, customerId: string) {
  const { data } = await admin
    .from("crm_subscriptions")
    .select("organization_id")
    .eq("stripe_customer_id", customerId)
    .maybeSingle();
  return data?.organization_id || null;
}

async function alertCompany(admin: Admin, organizationId: string, event: string, title: string, body: string, dedupe: string) {
  const { error } = await admin.from("admin_notifications").insert({
    organization_id: organizationId,
    event_type: event,
    title,
    body,
    section: "Billing",
    dedupe_key: dedupe,
  });
  if (error && error.code !== "23505") console.error("billing alert not saved", error.message);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const secret = Deno.env.get("STRIPE_CRM_WEBHOOK_SECRET");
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
    console.error("crm-billing-webhook signature check failed", error instanceof Error ? error.message : error);
    return json({ error: "Bad signature." }, 400);
  }
  // A test-mode event can never change live data (and the other way round).
  if (Boolean(event.livemode) !== stripeLivemode()) return json({ ignored: "other_mode" });
  // Connected-account events belong to member billing (stripe-webhook).
  if (event.account) return json({ ignored: "connected_account_event" });
  const admin = adminClient();
  const { error: seenError } = await admin
    .from("stripe_webhook_events")
    .insert({ id: event.id, type: event.type, account: null });
  if (seenError?.code === "23505") return json({ duplicate: true });

  try {
    const object: any = event.data?.object;
    let result: unknown = { ignored: event.type };
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        if (isTextPack(object)) result = await creditTextPack(admin, object);
        else if (isTextAddon(object) && object.subscription) result = await syncTextAddon(admin, String(object.subscription));
        else if (isCrm(object) && object.subscription) result = await syncCrmSubscription(admin, String(object.subscription));
        break;
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        if (isTextAddon(object)) result = await syncTextAddon(admin, object.id);
        else if (isCrm(object)) result = await syncCrmSubscription(admin, object.id);
        break;
      case "customer.subscription.trial_will_end":
        if (isCrm(object)) {
          const orgId = object.metadata.organization_id;
          result = await syncCrmSubscription(admin, object.id);
          if (orgId)
            await alertCompany(
              admin,
              orgId,
              "crm_trial_ending",
              "Your ReWash Club trial ends in 3 days",
              "Your card on file will be charged when the trial ends. Change or cancel your plan in Settings > Billing.",
              `crm_trial_ending:${object.id}`,
            );
        }
        break;
      case "invoice.paid":
      case "invoice.payment_failed": {
        const subId =
          object.parent?.subscription_details?.subscription ||
          (typeof object.subscription === "string" ? object.subscription : object.subscription?.id);
        const customerId = typeof object.customer === "string" ? object.customer : object.customer?.id;
        const orgId = customerId ? await orgForCustomer(admin, customerId) : null;
        if (!orgId) break;
        // The company's CRM plan and its Text marketing add-on are separate
        // subscriptions on the same customer: sync the one this invoice is for.
        const sub: any = subId ? await stripeClient().subscriptions.retrieve(String(subId)) : null;
        // A one-time text pack invoice has no subscription and nothing to sync.
        if (!sub && isTextPack(object)) break;
        if (sub && isTextAddon(sub)) {
          result = await syncTextAddon(admin, sub);
          if (event.type === "invoice.payment_failed")
            await alertCompany(
              admin,
              orgId,
              "text_addon_payment_failed",
              "Your Text marketing payment didn't go through",
              "Update your card in Settings > Billing to keep sending text blasts.",
              `text_addon_payment_failed:${object.id}:${object.attempt_count || 1}`,
            );
          break;
        }
        if (sub) result = await syncCrmSubscription(admin, sub);
        if (event.type === "invoice.payment_failed")
          await alertCompany(
            admin,
            orgId,
            "crm_payment_failed",
            "Your ReWash Club payment didn't go through",
            "Update your card in Settings > Billing within 7 days to keep full access to your workspace.",
            `crm_payment_failed:${object.id}:${object.attempt_count || 1}`,
          );
        break;
      }
    }
    return json({ received: true, result });
  } catch (error) {
    console.error(event.type, error);
    await admin.from("stripe_webhook_events").delete().eq("id", event.id);
    return json({ error: "Webhook failed." }, 500);
  }
});
