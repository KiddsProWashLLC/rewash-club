// Text marketing add-on billing on the platform Stripe account (same Stripe
// customer as the company's CRM plan, but its own subscription, marked
// metadata.kind = "rewash_text_addon"). Text packs are one-time Checkout
// payments marked metadata.kind = "rewash_text_pack".
//
// The CRM subscription sync (syncCrmSubscription) must never be fed these:
// the webhook routes by metadata.kind.
import { type Admin, stripeClient, stripeLivemode } from "./stripe.ts";
import {
  TEXT_ADDON,
  addonAccess,
  addonLabel,
  addonLookupKey,
  packLookupKey,
  storedAddonStatus,
  textsLeft,
} from "./text-addon.mjs";

export const ADDON_KIND = "rewash_text_addon";
export const PACK_KIND = "rewash_text_pack";
const iso = (seconds?: number | null) => (seconds ? new Date(seconds * 1000).toISOString() : null);

export async function addonRow(admin: Admin, organizationId: string) {
  const { data, error } = await admin.from("organization_text_billing").select("*").eq("organization_id", organizationId).maybeSingle();
  if (error) throw new Error(error.message.includes("does not exist") ? "Run the text marketing add-on SQL file in Supabase first." : error.message);
  return data;
}

async function isExempt(admin: Admin, organizationId: string) {
  const { data } = await admin.from("crm_subscriptions").select("exempt").eq("organization_id", organizationId).maybeSingle();
  return Boolean(data?.exempt);
}

/** A subscription made in the other Stripe mode doesn't count. */
const forThisMode = (row: any) =>
  row && row.stripe_subscription_id && row.livemode !== null && Boolean(row.livemode) !== stripeLivemode() && row.status !== "comped"
    ? { ...row, status: "none", stripe_subscription_id: null }
    : row;

/** Everything the Campaigns screen and the send checks need. */
export async function textAddonState(admin: Admin, organizationId: string) {
  let row: any = null;
  let sqlNeeded = false;
  try {
    row = forThisMode(await addonRow(admin, organizationId));
  } catch {
    sqlNeeded = true;
  }
  const exempt = await isExempt(admin, organizationId);
  const access = addonAccess(row, exempt);
  return {
    sql_needed: sqlNeeded,
    exempt,
    status: exempt ? "exempt" : row?.status || "none",
    unlocked: access.ok,
    reason: access.reason,
    label: access.ok ? "" : addonLabel(access.reason),
    cancel_at_period_end: Boolean(row?.cancel_at_period_end),
    current_period_end: row?.current_period_end || null,
    price: { monthly: TEXT_ADDON.monthlyPrice, texts: TEXT_ADDON.monthlyTexts, pack_price: TEXT_ADDON.packPrice, pack_texts: TEXT_ADDON.packTexts },
    ...textsLeft(row, exempt),
    row,
  };
}

/** Take texts before sending; give back with a negative count if the send failed. */
export async function useTexts(admin: Admin, organizationId: string, count: number) {
  const { data, error } = await admin.rpc("care_text_usage", { p_org: organizationId, p_count: count });
  if (error) {
    // Before the SQL runs nothing can be counted; only exempt companies may send.
    if (error.message.includes("does not exist") || error.code === "PGRST202")
      return (await isExempt(admin, organizationId)) ? { ok: true } : { ok: false, reason: "addon_needed" };
    throw new Error(`Text allowance check failed: ${error.message}`);
  }
  return data as { ok: boolean; reason?: string; left?: number };
}

/** Find (or make) the Stripe price for a lookup key. */
async function priceFor(lookupKey: string, make: () => Promise<any>) {
  const stripe = stripeClient();
  const found = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
  if (found.data[0]) return found.data[0].id as string;
  const created = await make();
  return created.id as string;
}

export async function addonPriceId() {
  const stripe = stripeClient();
  const cents = TEXT_ADDON.monthlyPrice * 100;
  return priceFor(addonLookupKey(cents), async () => {
    const product = await stripe.products.create(
      { name: "ReWash Club Text marketing", description: `Text blasts, ${TEXT_ADDON.monthlyTexts.toLocaleString("en-US")} texts a month included`, metadata: { kind: ADDON_KIND } },
      { idempotencyKey: `rewash-text-addon-product-${stripeLivemode() ? "live" : "test"}` },
    );
    return stripe.prices.create({
      product: product.id,
      currency: "usd",
      unit_amount: cents,
      recurring: { interval: "month" },
      lookup_key: addonLookupKey(cents),
      metadata: { kind: ADDON_KIND },
    });
  });
}

export async function packPriceId() {
  const stripe = stripeClient();
  const cents = TEXT_ADDON.packPrice * 100;
  return priceFor(packLookupKey(cents, TEXT_ADDON.packTexts), async () => {
    const product = await stripe.products.create(
      { name: `${TEXT_ADDON.packTexts.toLocaleString("en-US")} marketing texts`, description: "Extra texts for ReWash Club text blasts. They don't expire.", metadata: { kind: PACK_KIND } },
      { idempotencyKey: `rewash-text-pack-product-${TEXT_ADDON.packTexts}-${stripeLivemode() ? "live" : "test"}` },
    );
    return stripe.prices.create({
      product: product.id,
      currency: "usd",
      unit_amount: cents,
      lookup_key: packLookupKey(cents, TEXT_ADDON.packTexts),
      metadata: { kind: PACK_KIND, texts: String(TEXT_ADDON.packTexts) },
    });
  });
}

/** Save the add-on subscription's state. Safe to run twice. */
export async function syncTextAddon(admin: Admin, subscriptionOrId: any) {
  const stripe = stripeClient();
  const sub: any = typeof subscriptionOrId === "string" ? await stripe.subscriptions.retrieve(subscriptionOrId) : subscriptionOrId;
  const organizationId = String(sub.metadata?.organization_id || "");
  if (!organizationId) return { skipped: "unknown_company" };
  const current = await addonRow(admin, organizationId);
  const status = storedAddonStatus(sub.status);
  // An add-on given free by ReWash Club stays free when an old paid one ends.
  if (current?.status === "comped" && status !== "active") return { skipped: "comped" };
  // A newer add-on subscription wins over events about an old one.
  if (current?.stripe_subscription_id && current.stripe_subscription_id !== sub.id && ["active", "past_due"].includes(current.status) && status === "canceled")
    return { skipped: "old_subscription" };
  const item = sub.items?.data?.[0];
  const { error } = await admin.from("organization_text_billing").upsert(
    {
      organization_id: organizationId,
      status,
      stripe_subscription_id: sub.id,
      livemode: Boolean(sub.livemode),
      current_period_end: iso(item?.current_period_end ?? sub.current_period_end),
      cancel_at_period_end: Boolean(sub.cancel_at_period_end || sub.cancel_at),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id" },
  );
  if (error) throw new Error(`Text add-on not saved: ${error.message}`);
  return { organization_id: organizationId, status };
}

/** Add the texts from a paid pack checkout (once per checkout). */
export async function creditTextPack(admin: Admin, session: any) {
  if (session?.metadata?.kind !== PACK_KIND || session.payment_status !== "paid") return { skipped: "not_paid" };
  const organizationId = String(session.metadata.organization_id || "");
  const texts = Math.round(Number(session.metadata.texts || 0));
  if (!organizationId || !(texts > 0)) return { skipped: "bad_metadata" };
  const { data, error } = await admin.rpc("care_text_add_credits", {
    p_org: organizationId,
    p_texts: texts,
    p_purchase_id: session.id,
    p_amount: (session.amount_total || 0) / 100,
    p_livemode: Boolean(session.livemode),
  });
  if (error) throw new Error(`Texts not added: ${error.message}`);
  return { organization_id: organizationId, texts, ...(data || {}) };
}

/** Route any Stripe subscription to the right sync by its kind. */
export const isTextAddon = (object: any) => object?.metadata?.kind === ADDON_KIND;
export const isTextPack = (object: any) => object?.metadata?.kind === PACK_KIND;
