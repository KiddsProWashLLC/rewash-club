// ReWash Club CRM subscription: what a company pays ReWash Club for the CRM.
// Runs on the platform's own Stripe account (Stripe Billing), not Connect.
//
// Company actions (owner/admin of the company; staff can read status):
//   status    -> { subscription, access, plans, active_members, ... }
//   checkout  { plan_key, origin } -> { url }  Stripe Checkout, 21-day trial
//   portal    { origin } -> { url }            Stripe Customer Portal (card, invoices, cancel)
//   checkout  { ..., start_now: true }         no trial: billing starts today (unlocks texting setup)
//   start_now                                  end the free trial early on an existing plan; charges today
//   sync      { session_id }                   after returning from Checkout
//   text_addon_checkout { origin }               Text marketing add-on ($29/mo) Checkout
//   text_pack_checkout  { origin, packs }        prepaid texts (one-time Checkout)
//   text_sync           { session_id }           after returning from either
//
// Platform owner actions (/rewash):
//   owner_list                                  every company's billing
//   owner_set_exempt   { organization_id, exempt }
//   owner_extend_trial { organization_id, days }
//   owner_save_plan    { key, name, description, monthly_price, member_limit, active, sort }
//   owner_text_addon   { organization_id, mode: "comp" | "remove" | "credits", texts }
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, cors, json } from "../_shared/messaging.ts";
import { companyUser, fail, returnOrigin, stripeClient, stripeConfigured, stripeLivemode } from "../_shared/stripe.ts";
import {
  activeMemberCount,
  crmCustomer,
  modeKey,
  PLATFORM_OWNER_EMAIL,
  subscriptionRow,
  syncCrmSubscription,
} from "../_shared/crm-billing.ts";
import { checkoutTrialEnd, crmAccess, forStripeMode } from "../_shared/crm-access.mjs";
import {
  ADDON_KIND,
  PACK_KIND,
  addonPriceId,
  creditTextPack,
  packPriceId,
  syncTextAddon,
  textAddonState,
} from "../_shared/text-addon-billing.ts";
import { TEXT_ADDON } from "../_shared/text-addon.mjs";

/** What the owner console shows per company for the Text marketing add-on. */
async function ownerTextAddon(admin: any, organizationId: string) {
  const { row: _row, ...state } = await textAddonState(admin, organizationId);
  return state;
}

const publicPlan = (p: any) => ({
  key: p.key,
  name: p.name,
  description: p.description,
  monthly_price: Number(p.monthly_price),
  member_limit: p.member_limit,
  active: p.active,
  sort: p.sort,
  ready: Boolean(p.stripe?.[modeKey()]?.price),
});

const forThisMode = (s: any) => forStripeMode(s, stripeLivemode());

const publicSub = (s: any) =>
  s && {
    exempt: s.exempt,
    status: s.status,
    plan_key: s.plan_key,
    trial_ends_at: s.trial_ends_at,
    card_brand: s.card_brand,
    card_last4: s.card_last4,
    monthly_amount: s.monthly_amount,
    current_period_end: s.current_period_end,
    cancel_at_period_end: s.cancel_at_period_end,
    past_due_since: s.past_due_since,
    canceled_at: s.canceled_at,
    has_customer: Boolean(s.stripe_customer_id),
    stripe_customer_id: s.stripe_customer_id,
    stripe_subscription_id: s.stripe_subscription_id,
  };

/** Make sure the plan has a Stripe product and a price for its current amount (this mode). */
async function ensureStripePrice(admin: any, plan: any) {
  const stripe = stripeClient();
  const mode = modeKey();
  const stored = plan.stripe?.[mode] || {};
  const cents = Math.round(Number(plan.monthly_price) * 100);
  let product = stored.product as string | undefined;
  if (!product) {
    const created = await stripe.products.create(
      { name: `ReWash Club ${plan.name}`, metadata: { kind: "rewash_crm", plan_key: plan.key } },
      { idempotencyKey: `rewash-crm-product-${plan.key}-${mode}` },
    );
    product = created.id;
  } else {
    await stripe.products.update(product, { name: `ReWash Club ${plan.name}` }).catch(() => null);
  }
  let price = stored.price as string | undefined;
  const old: string[] = stored.old || [];
  if (!price || stored.cents !== cents) {
    const created = await stripe.prices.create({
      product,
      currency: "usd",
      unit_amount: cents,
      recurring: { interval: "month" },
      metadata: { kind: "rewash_crm", plan_key: plan.key },
    });
    // Companies already on the old price keep it; it just stops being offered.
    if (price) old.push(price);
    price = created.id;
  }
  const stripeJson = { ...(plan.stripe || {}), [mode]: { product, price, cents, old } };
  const { data, error } = await admin
    .from("crm_plans")
    .update({ stripe: stripeJson, updated_at: new Date().toISOString() })
    .eq("key", plan.key)
    .select("*")
    .single();
  if (error) throw new Error(`Plan not saved: ${error.message}`);
  return data;
}

async function ownerList(admin: any) {
  const [{ data: orgs }, { data: subs }, { data: plans }] = await Promise.all([
    admin.from("organizations").select("id,name,slug,created_at").order("created_at"),
    admin.from("crm_subscriptions").select("*"),
    admin.from("crm_plans").select("*").order("sort"),
  ]);
  const byOrg = new Map((subs || []).map((s: any) => [s.organization_id, s]));
  return {
    configured: stripeConfigured(),
    livemode: stripeLivemode(),
    webhook_ready: Boolean(Deno.env.get("STRIPE_CRM_WEBHOOK_SECRET")),
    plans: (plans || []).map(publicPlan),
    companies: (orgs || []).map((o: any) => {
      const sub = forThisMode(byOrg.get(o.id) || null);
      return { organization_id: o.id, name: o.name, slug: o.slug, subscription: publicSub(sub), access: crmAccess(sub) };
    }),
    text_addon: Object.fromEntries(
      await Promise.all((orgs || []).map(async (o: any) => [o.id, await ownerTextAddon(admin, o.id).catch(() => null)])),
    ),
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = adminClient();
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "status");

    // Platform owner ------------------------------------------------------------
    if (action.startsWith("owner_")) {
      const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
      const {
        data: { user },
      } = await admin.auth.getUser(token);
      if (!user || user.app_metadata?.platform_role !== "owner" || user.email?.toLowerCase() !== PLATFORM_OWNER_EMAIL)
        return fail("ReWash Club owner access required.", 403);

      if (action === "owner_list") return json(await ownerList(admin));

      if (action === "owner_set_exempt") {
        const organizationId = String(body.organization_id || "");
        await subscriptionRow(admin, organizationId);
        const { error } = await admin
          .from("crm_subscriptions")
          .update({ exempt: Boolean(body.exempt), updated_at: new Date().toISOString() })
          .eq("organization_id", organizationId);
        if (error) return fail(error.message);
        return json(await ownerList(admin));
      }

      if (action === "owner_extend_trial") {
        const organizationId = String(body.organization_id || "");
        const days = Math.round(Number(body.days));
        if (!(days >= 1 && days <= 365)) return fail("Choose between 1 and 365 days.");
        const row = await subscriptionRow(admin, organizationId);
        if (row?.stripe_subscription_id && ["active", "past_due", "unpaid"].includes(row.status))
          return fail("This company is already paying. Comp it instead, or give a coupon in Stripe.");
        const from = Math.max(Date.now(), new Date(row?.trial_ends_at || 0).getTime());
        const trialEnd = new Date(from + days * 86400000);
        if (row?.stripe_subscription_id && row.status === "trialing") {
          // Push Stripe's trial out too so the card isn't charged early.
          await stripeClient().subscriptions.update(row.stripe_subscription_id, {
            trial_end: Math.floor(trialEnd.getTime() / 1000),
            proration_behavior: "none",
          });
        }
        const { error } = await admin
          .from("crm_subscriptions")
          .update({ trial_ends_at: trialEnd.toISOString(), updated_at: new Date().toISOString() })
          .eq("organization_id", organizationId);
        if (error) return fail(error.message);
        return json(await ownerList(admin));
      }

      if (action === "owner_text_addon") {
        const organizationId = String(body.organization_id || "");
        const { data: org } = await admin.from("organizations").select("id").eq("id", organizationId).maybeSingle();
        if (!org) return fail("Company not found.", 404);
        const mode = String(body.mode || "");
        const now = new Date().toISOString();
        const { data: row, error: rowError } = await admin.from("organization_text_billing").select("*").eq("organization_id", organizationId).maybeSingle();
        if (rowError) return fail("Run the text marketing add-on SQL file in Supabase first.", 409);
        const paidSub = row?.stripe_subscription_id && ["active", "past_due", "unpaid"].includes(row.status) && Boolean(row.livemode) === stripeLivemode();
        if (mode === "comp" || mode === "remove") {
          // Giving it free or taking it away both end a paid add-on right away,
          // so the company is never charged for something it gets free.
          if (paidSub && stripeConfigured())
            await stripeClient().subscriptions.cancel(row.stripe_subscription_id, { prorate: true } as any).catch((e: any) => {
              if (!String(e?.message || "").includes("No such subscription")) throw e;
            });
          const { error } = await admin.from("organization_text_billing").upsert(
            {
              organization_id: organizationId,
              status: mode === "comp" ? "comped" : "canceled",
              comped_at: mode === "comp" ? now : null,
              cancel_at_period_end: false,
              updated_at: now,
            },
            { onConflict: "organization_id" },
          );
          if (error) return fail(error.message);
          return json(await ownerList(admin));
        }
        if (mode === "credits") {
          const texts = Math.round(Number(body.texts));
          if (!(texts >= 1 && texts <= 100000)) return fail("Give between 1 and 100,000 texts.");
          const { error } = await admin.rpc("care_text_add_credits", {
            p_org: organizationId,
            p_texts: texts,
            p_purchase_id: `owner:${crypto.randomUUID()}`,
            p_amount: 0,
            p_livemode: stripeLivemode(),
          });
          if (error) return fail(error.message);
          return json(await ownerList(admin));
        }
        return fail("Unknown add-on change.");
      }

      if (action === "owner_save_plan") {
        const key = String(body.key || "")
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, "");
        const name = String(body.name || "").trim();
        const price = Number(body.monthly_price);
        const limit = body.member_limit === null || body.member_limit === "" ? null : Math.round(Number(body.member_limit));
        if (!key || !name) return fail("Give the plan a name.");
        if (!(price >= 1 && price <= 10000)) return fail("Enter a monthly price between $1 and $10,000.");
        if (limit !== null && !(limit > 0)) return fail("Member limit must be a positive number, or blank for unlimited.");
        const { data: plan, error } = await admin
          .from("crm_plans")
          .upsert(
            {
              key,
              name,
              description: String(body.description || "").trim() || null,
              monthly_price: price,
              member_limit: limit,
              active: body.active !== false,
              sort: Number.isFinite(Number(body.sort)) ? Number(body.sort) : 0,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "key" },
          )
          .select("*")
          .single();
        if (error) return fail(error.message);
        if (stripeConfigured() && plan.active) await ensureStripePrice(admin, plan);
        return json(await ownerList(admin));
      }
      return fail("Unknown action.");
    }

    // Company ---------------------------------------------------------------------
    const who = await companyUser(admin, req, body.organization_id ? String(body.organization_id) : undefined);
    if (!who?.role) return fail("Company admin access required.", 403);
    const organizationId = who.organizationId;
    const canManage = ["owner", "admin"].includes(who.role);
    const isPlatformOwner =
      who.user.app_metadata?.platform_role === "owner" && who.user.email?.toLowerCase() === PLATFORM_OWNER_EMAIL;

    if (action === "sync" && body.session_id) {
      if (!stripeConfigured()) return fail("Stripe isn't set up yet.", 503);
      const session: any = await stripeClient().checkout.sessions.retrieve(String(body.session_id));
      if (session.metadata?.organization_id !== organizationId) return fail("That checkout belongs to another company.", 403);
      if (session.subscription) await syncCrmSubscription(admin, String(session.subscription));
    }

    if (action === "text_sync" && body.session_id) {
      if (!stripeConfigured()) return fail("Stripe isn't set up yet.", 503);
      const session: any = await stripeClient().checkout.sessions.retrieve(String(body.session_id));
      if (session.metadata?.organization_id !== organizationId) return fail("That checkout belongs to another company.", 403);
      if (session.metadata?.kind === PACK_KIND) await creditTextPack(admin, session);
      else if (session.metadata?.kind === ADDON_KIND && session.subscription) await syncTextAddon(admin, String(session.subscription));
      const { row: _row, ...state } = await textAddonState(admin, organizationId);
      return json({ text_addon: state, kind: session.metadata?.kind || null, paid: session.payment_status === "paid" || session.status === "complete" });
    }

    if (action === "text_addon_checkout" || action === "text_pack_checkout") {
      if (!canManage) return fail("Only the company owner or an admin can manage billing.", 403);
      if (!stripeConfigured()) return fail("Billing isn't switched on yet. Contact ReWash Club.", 503);
      const state = await textAddonState(admin, organizationId);
      if (state.sql_needed) return fail("Text marketing isn't switched on yet. Contact ReWash Club.", 409);
      if (state.exempt) return fail("Text marketing is included free for your company.");
      const origin = await returnOrigin(admin, body.origin, organizationId);
      const customer = await crmCustomer(admin, organizationId, who.user.email);
      const back = `${origin}/admin?text_session={CHECKOUT_SESSION_ID}#campaigns`;
      if (action === "text_addon_checkout") {
        if (state.unlocked) return fail("You already have Text marketing. Use Manage billing to change it.");
        const meta = { organization_id: organizationId, kind: ADDON_KIND };
        const session = await stripeClient().checkout.sessions.create({
          mode: "subscription",
          customer,
          line_items: [{ price: await addonPriceId(), quantity: 1 }],
          payment_method_collection: "always",
          allow_promotion_codes: true,
          subscription_data: { metadata: meta, description: "ReWash Club Text marketing" },
          metadata: meta,
          client_reference_id: organizationId,
          success_url: back,
          cancel_url: `${origin}/admin#campaigns`,
        } as any);
        return json({ url: session.url });
      }
      if (!state.unlocked) return fail("Add Text marketing first. Text packs add to its monthly texts.");
      const packs = Math.round(Number(body.packs || 1));
      if (!(packs >= 1 && packs <= TEXT_ADDON.maxPacks)) return fail(`Choose 1 to ${TEXT_ADDON.maxPacks} packs.`);
      const meta = { organization_id: organizationId, kind: PACK_KIND, texts: String(packs * TEXT_ADDON.packTexts) };
      const session = await stripeClient().checkout.sessions.create({
        mode: "payment",
        customer,
        line_items: [{ price: await packPriceId(), quantity: packs }],
        payment_intent_data: { metadata: meta, description: `${(packs * TEXT_ADDON.packTexts).toLocaleString("en-US")} marketing texts` },
        invoice_creation: { enabled: true, invoice_data: { metadata: meta } },
        metadata: meta,
        client_reference_id: organizationId,
        success_url: back,
        cancel_url: `${origin}/admin#campaigns`,
      } as any);
      return json({ url: session.url });
    }

    if (action === "checkout") {
      if (!canManage) return fail("Only the company owner or an admin can manage billing.", 403);
      if (!stripeConfigured()) return fail("Billing isn't switched on yet. Contact ReWash Club.", 503);
      const row = await subscriptionRow(admin, organizationId);
      if (row?.exempt) return fail("Your workspace is complimentary. There's nothing to pay.");
      // A subscription from the other Stripe mode (e.g. a test plan after going
      // live) doesn't count: the company picks a real plan again.
      if (
        row?.stripe_subscription_id &&
        row.livemode === stripeLivemode() &&
        !["canceled", "incomplete"].includes(row.status)
      )
        return fail("You already have a plan. Use Manage billing to change it.");
      const { data: plan } = await admin.from("crm_plans").select("*").eq("key", String(body.plan_key || "")).maybeSingle();
      if (!plan || !plan.active) return fail("Choose one of the plans shown.");
      const ready = plan.stripe?.[modeKey()]?.price ? plan : await ensureStripePrice(admin, plan);
      const priceId = ready.stripe[modeKey()].price;
      const customer = await crmCustomer(admin, organizationId, who.user.email);
      const origin = await returnOrigin(admin, body.origin, organizationId);
      // start_now skips what's left of the free trial: texting number setup
      // only opens on a paid plan, so some companies want to start paying today.
      const trialEnd = body.start_now ? null : checkoutTrialEnd(row?.trial_ends_at);
      const meta = { organization_id: organizationId, kind: "rewash_crm", plan_key: plan.key };
      const session = await stripeClient().checkout.sessions.create({
        mode: "subscription",
        customer,
        line_items: [{ price: priceId, quantity: 1 }],
        payment_method_collection: "always",
        allow_promotion_codes: true,
        subscription_data: {
          ...(trialEnd ? { trial_end: trialEnd } : {}),
          metadata: meta,
          description: `ReWash Club ${plan.name}`,
        },
        metadata: meta,
        client_reference_id: organizationId,
        success_url: `${origin}/admin?crm_session={CHECKOUT_SESSION_ID}#billing`,
        cancel_url: `${origin}/admin#billing`,
      } as any);
      return json({ url: session.url });
    }

    if (action === "start_now") {
      // A company on its free trial with a plan already chosen starts paying
      // today (Stripe charges the card now), which unlocks texting setup.
      if (!canManage) return fail("Only the company owner or an admin can manage billing.", 403);
      if (!stripeConfigured()) return fail("Billing isn't switched on yet. Contact ReWash Club.", 503);
      const row = forThisMode(await subscriptionRow(admin, organizationId));
      if (row?.exempt) return fail("Your workspace is complimentary. There's nothing to pay.");
      if (!row?.stripe_subscription_id || row.status !== "trialing") return fail("Choose a plan first.");
      try {
        const updated = await stripeClient().subscriptions.update(row.stripe_subscription_id, {
          trial_end: "now",
          proration_behavior: "none",
          // If the card is declined, change nothing: the trial keeps running.
          payment_behavior: "error_if_incomplete",
          expand: ["default_payment_method"],
        } as any);
        await syncCrmSubscription(admin, updated);
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        return fail(`Your card couldn't be charged, so your trial keeps going. ${message}`.trim(), 402);
      }
    }

    if (action === "portal") {
      if (!canManage) return fail("Only the company owner or an admin can manage billing.", 403);
      if (!stripeConfigured()) return fail("Billing isn't switched on yet. Contact ReWash Club.", 503);
      const row = await subscriptionRow(admin, organizationId);
      if (!row?.stripe_customer_id || row.livemode !== stripeLivemode()) return fail("Choose a plan first.");
      const portal = await stripeClient().billingPortal.sessions.create({
        customer: row.stripe_customer_id,
        return_url: `${await returnOrigin(admin, body.origin, organizationId)}/admin#billing`,
      });
      return json({ url: portal.url });
    }

    // status (and after sync)
    const [stored, { data: plans }, members] = await Promise.all([
      subscriptionRow(admin, organizationId),
      admin.from("crm_plans").select("*").order("sort"),
      activeMemberCount(admin, organizationId),
    ]);
    const row = forThisMode(stored);
    return json({
      configured: stripeConfigured(),
      livemode: stripeLivemode(),
      can_manage: canManage,
      platform_owner: isPlatformOwner,
      subscription: publicSub(row),
      access: crmAccess(row),
      plans: (plans || []).filter((p: any) => p.active || p.key === row?.plan_key).map(publicPlan),
      active_members: members,
    });
  } catch (error) {
    console.error(error);
    return fail(error instanceof Error ? error.message : "Billing request failed.", 500);
  }
});
