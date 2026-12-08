// ReWash Club CRM subscriptions: companies paying ReWash Club for the CRM.
//
// These run on the platform's own Stripe account (no stripeAccount header),
// unlike member billing, which runs on each company's connected account.
//
// Function secrets (set in Supabase, never in the repo):
//   STRIPE_SECRET_KEY               platform secret key (shared with Connect)
//   STRIPE_CRM_WEBHOOK_SECRET       signing secret of the crm-billing-webhook endpoint
import { type Admin, stripeClient, stripeLivemode } from "./stripe.ts";
import { storedStatus } from "./crm-access.mjs";

export const PLATFORM_OWNER_EMAIL = "kiddsprowash@gmail.com";
export const modeKey = () => (stripeLivemode() ? "live" : "test");

const iso = (seconds?: number | null) => (seconds ? new Date(seconds * 1000).toISOString() : null);

export async function subscriptionRow(admin: Admin, organizationId: string) {
  const { data } = await admin
    .from("crm_subscriptions")
    .select("*")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (data) return data;
  // Companies created before the migration's trigger existed.
  const { data: created } = await admin
    .from("crm_subscriptions")
    .upsert({ organization_id: organizationId }, { onConflict: "organization_id" })
    .select("*")
    .single();
  return created;
}

/** The Stripe customer for the company on the platform account, created on first use. */
export async function crmCustomer(admin: Admin, organizationId: string, email?: string | null) {
  const stripe = stripeClient();
  const row = await subscriptionRow(admin, organizationId);
  if (row?.stripe_customer_id && row.livemode === stripeLivemode()) return row.stripe_customer_id as string;
  const { data: org } = await admin
    .from("organizations")
    .select("name,support_email")
    .eq("id", organizationId)
    .single();
  const customer = await stripe.customers.create(
    {
      name: org?.name || undefined,
      email: org?.support_email || email || undefined,
      metadata: { organization_id: organizationId, kind: "rewash_crm" },
    },
    { idempotencyKey: `rewash-crm-customer-${organizationId}-${modeKey()}` },
  );
  await admin
    .from("crm_subscriptions")
    .update({
      stripe_customer_id: customer.id,
      stripe_subscription_id: null,
      livemode: stripeLivemode(),
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", organizationId);
  return customer.id;
}

/** Plan key whose Stripe price (this mode) matches. */
async function planForPrice(admin: Admin, priceId: string | null) {
  if (!priceId) return null;
  const { data } = await admin.from("crm_plans").select("key,stripe");
  const mode = modeKey();
  return (data || []).find((p: any) => p.stripe?.[mode]?.price === priceId || (p.stripe?.[mode]?.old || []).includes(priceId))?.key || null;
}

/**
 * Save a Stripe subscription onto the company's row. Called by the webhook and
 * when the owner comes back from Checkout, so it must be safe to run twice.
 */
export async function syncCrmSubscription(admin: Admin, subscriptionOrId: any) {
  const stripe = stripeClient();
  const sub: any =
    typeof subscriptionOrId === "string"
      ? await stripe.subscriptions.retrieve(subscriptionOrId, { expand: ["default_payment_method"] })
      : subscriptionOrId;
  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
  let organizationId = String(sub.metadata?.organization_id || "");
  if (!organizationId) {
    const { data } = await admin
      .from("crm_subscriptions")
      .select("organization_id")
      .eq("stripe_customer_id", customerId)
      .maybeSingle();
    organizationId = data?.organization_id || "";
  }
  if (!organizationId) return { skipped: "unknown_company" };

  const current = await subscriptionRow(admin, organizationId);
  // A newer subscription for this company wins over events about an old one.
  if (
    current?.stripe_subscription_id &&
    current.stripe_subscription_id !== sub.id &&
    !["canceled", "incomplete"].includes(current.status) &&
    storedStatus(sub.status) === "canceled"
  )
    return { skipped: "old_subscription" };

  let pm: any = sub.default_payment_method;
  if (typeof pm === "string") pm = await stripe.paymentMethods.retrieve(pm).catch(() => null);
  const item = sub.items?.data?.[0];
  const price = item?.price;
  const status = storedStatus(sub.status);
  const now = new Date().toISOString();
  const values: Record<string, unknown> = {
    status,
    stripe_customer_id: customerId,
    stripe_subscription_id: sub.id,
    livemode: Boolean(sub.livemode),
    plan_key: (await planForPrice(admin, price?.id || null)) || current?.plan_key || null,
    monthly_amount: price?.unit_amount != null ? price.unit_amount / 100 : null,
    current_period_end: iso(item?.current_period_end ?? sub.current_period_end),
    cancel_at_period_end: Boolean(sub.cancel_at_period_end || sub.cancel_at),
    canceled_at: status === "canceled" ? iso(sub.ended_at || sub.canceled_at) || now : null,
    past_due_since:
      ["past_due", "unpaid"].includes(status) ? current?.past_due_since || now : null,
    updated_at: now,
  };
  if (sub.trial_end) values.trial_ends_at = iso(sub.trial_end);
  // Once billing has started (paid or failed), the free trial is over.
  else if (["active", "past_due", "unpaid"].includes(status) && current?.trial_ends_at && new Date(current.trial_ends_at) > new Date())
    values.trial_ends_at = now;
  if (pm?.card) {
    values.card_brand = pm.card.brand;
    values.card_last4 = pm.card.last4;
  }
  const { error } = await admin.from("crm_subscriptions").update(values).eq("organization_id", organizationId);
  if (error) throw new Error(`CRM subscription not saved: ${error.message}`);
  return { organization_id: organizationId, status };
}

/** Count members with an active membership, for plan limits. */
export async function activeMemberCount(admin: Admin, organizationId: string) {
  const { data, error } = await admin
    .from("memberships")
    .select("member_id,members!inner(organization_id)")
    .eq("status", "active")
    .eq("members.organization_id", organizationId);
  if (error) return null;
  return new Set((data || []).map((row: any) => row.member_id)).size;
}
