// Stripe helpers shared by the payment edge functions.
//
// ReWash Club is the Stripe Connect platform. Each company connects its own
// Stripe account; every customer, card, invoice and subscription lives on that
// company's account (direct charges), so the money goes straight to them.
//
// Function secrets (set in Supabase, never in the repo):
//   STRIPE_SECRET_KEY            platform secret key (sk_test_... first)
//   STRIPE_WEBHOOK_SECRET        signing secret of the Connect webhook endpoint
//   STRIPE_PLATFORM_FEE_PERCENT  optional, e.g. "1" to keep 1% of each charge
import { DEFAULT_TIME_ZONE, orgTimeZone } from "./time-zone.ts";
import Stripe from "npm:stripe@23.2.0";
import { adminClient, json } from "./messaging.ts";
import { billingPlan, billingStatusFromStripe } from "./billing-schedule.mjs";

export { Stripe };
export type Admin = ReturnType<typeof adminClient>;

export const stripeConfigured = () => Boolean(Deno.env.get("STRIPE_SECRET_KEY"));
export const stripeLivemode = () =>
  /^(sk|rk)_live_/.test(Deno.env.get("STRIPE_SECRET_KEY") || "");

let client: Stripe | null = null;
export const stripeClient = () => {
  const key = Deno.env.get("STRIPE_SECRET_KEY");
  if (!key) throw new Error("Stripe is not set up on the server yet.");
  if (!client)
    client = new Stripe(key, {
      httpClient: Stripe.createFetchHttpClient(),
      appInfo: { name: "ReWash Club" },
    });
  return client;
};

export const fail = (message: string, status = 400, code = "error") =>
  json({ error: message, code }, status);

export const platformFeePercent = () => {
  const n = Number(Deno.env.get("STRIPE_PLATFORM_FEE_PERCENT") || 0);
  return Number.isFinite(n) && n > 0 && n < 50 ? n : 0;
};

/**
 * Where to send someone back after a Stripe page. Only our own app hosts
 * (plus any extra host given, such as a company's custom domain) are allowed,
 * so a Stripe link can never bounce a user to someone else's site.
 */
export async function returnOrigin(admin: Admin | null, requested: unknown, organizationId?: string) {
  const base = String(Deno.env.get("APP_BASE_URL") || "https://app.rewashclub.com").replace(/\/$/, "");
  let url: URL;
  try {
    url = new URL(String(requested || ""));
  } catch {
    return base;
  }
  const host = url.hostname.toLowerCase();
  const baseHost = new URL(base).hostname;
  if (host === "localhost" || host === "127.0.0.1") return url.origin;
  if (url.protocol !== "https:") return base;
  if (host === baseHost || host === "rewashclub.com" || host.endsWith(".rewashclub.com")) return url.origin;
  if (admin && organizationId) {
    const { data } = await admin.from("organizations").select("custom_domain").eq("id", organizationId).maybeSingle();
    const custom = String(data?.custom_domain || "").toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (custom && host === custom) return url.origin;
  }
  return base;
}

// The calendar day in Eastern time (plans start and bill by the company's day, not UTC).
/** Today in the company's time zone (Eastern when none is given). */
export const today = (zone: string = DEFAULT_TIME_ZONE) => new Date().toLocaleDateString("en-CA", { timeZone: zone });
const unixNoon = (isoDate: string) =>
  Math.floor(new Date(`${isoDate}T17:00:00Z`).getTime() / 1000);
const isoFromUnix = (seconds?: number | null) =>
  seconds ? new Date(seconds * 1000).toISOString().slice(0, 10) : null;

/** The signed-in user and their role in the company, if any. */
export async function companyUser(admin: Admin, req: Request, organizationId?: string) {
  const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
  if (!token) return null;
  const {
    data: { user },
  } = await admin.auth.getUser(token);
  if (!user) return null;
  const orgId = organizationId || String(user.app_metadata?.organization_id || "");
  let role = "";
  if (orgId) {
    const { data } = await admin
      .from("organization_users")
      .select("role")
      .eq("auth_user_id", user.id)
      .eq("organization_id", orgId)
      .maybeSingle();
    role = data?.role || "";
    if (!role && user.app_metadata?.platform_role === "owner") role = "owner";
  }
  return { user, organizationId: orgId, role };
}

/** The company's connected account, only when it belongs to the current mode (test or live). */
export async function paymentAccount(admin: Admin, organizationId: string) {
  const { data } = await admin
    .from("payment_accounts")
    .select("*")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (!data || data.livemode !== stripeLivemode()) return null;
  return data;
}

/**
 * The company's account, re-checked with Stripe while it can't take cards yet.
 * Stripe sends no webhook to this app when a new company's account is
 * approved, so this is how a customer page sees "payments on" straight away.
 */
export async function readyPaymentAccount(admin: Admin, organizationId: string) {
  const account = await paymentAccount(admin, organizationId);
  if (!account || account.charges_enabled) return account;
  try {
    return (await refreshAccount(admin, organizationId, account.stripe_account_id)) || account;
  } catch (error) {
    console.error("Stripe account refresh failed", error instanceof Error ? error.message : error);
    return account;
  }
}

/** Read the account's status from Stripe and save it. */
export async function refreshAccount(admin: Admin, organizationId: string, accountId: string) {
  const stripe = stripeClient();
  const account: any = await stripe.v2.core.accounts.retrieve(accountId, {
    include: ["configuration.merchant", "requirements"],
  });
  const card = account?.configuration?.merchant?.capabilities?.card_payments?.status;
  const due = (account?.requirements?.entries || []).filter(
    (entry: any) =>
      entry?.awaiting_action_from !== "stripe" &&
      ["currently_due", "past_due"].includes(String(entry?.minimum_deadline?.status || "")),
  ).length;
  const values = {
    charges_enabled: card === "active",
    details_submitted: card === "active" || card === "pending" || due === 0,
    requirements_due: due,
    updated_at: new Date().toISOString(),
  };
  const { data } = await admin
    .from("payment_accounts")
    .update(values)
    .eq("organization_id", organizationId)
    .eq("stripe_account_id", accountId)
    .select("*")
    .maybeSingle();
  return data;
}

/** Add an alert to the admin bell (and email/text through notify-admins). */
export async function notifyCompany(
  admin: Admin,
  organizationId: string,
  event: string,
  title: string,
  body: string | null,
  memberId: string | null,
  dedupe: string,
  section = "Agreements",
) {
  const { error } = await admin.from("admin_notifications").insert({
    organization_id: organizationId,
    event_type: event,
    title,
    body,
    section,
    member_id: memberId,
    dedupe_key: dedupe,
  });
  if (error && error.code !== "23505") console.error("payment alert not saved", error.message);
}

const memberName = (m: any) =>
  `${m?.first_name || ""} ${m?.last_name || ""}`.trim() || "A member";
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/**
 * True when the plan's first payment is already paid: recorded by the company
 * as taken outside the app (cash, check) or charged earlier. Then adding a
 * card never charges it again.
 */
export async function setupAlreadyPaid(admin: Admin, agreementId: string) {
  const { count } = await admin
    .from("payments")
    .select("id", { count: "exact", head: true })
    .eq("agreement_id", agreementId)
    .eq("kind", "setup")
    .eq("status", "paid");
  return (count || 0) > 0;
}

/**
 * A customer finished Stripe Checkout (setup mode) and saved a card.
 * Puts the card on file, charges the first payment and starts the
 * subscription. Safe to call twice (webhook and the return page both call it).
 */
export async function completeCardSetup(admin: Admin, accountId: string, sessionOrId: any) {
  const stripe = stripeClient(),
    opts = { stripeAccount: accountId };
  const session: any =
    typeof sessionOrId === "string"
      ? await stripe.checkout.sessions.retrieve(sessionOrId, { expand: ["setup_intent"] }, opts)
      : sessionOrId;
  if (session.mode !== "setup" || session.status !== "complete")
    return { skipped: "not_complete" };
  const agreementId = String(session.metadata?.agreement_id || "");
  if (!agreementId) return { skipped: "not_a_rewash_session" };
  const setupIntent: any =
    typeof session.setup_intent === "string"
      ? await stripe.setupIntents.retrieve(session.setup_intent, {}, opts)
      : session.setup_intent;
  const paymentMethodId =
    typeof setupIntent?.payment_method === "string"
      ? setupIntent.payment_method
      : setupIntent?.payment_method?.id;
  if (!paymentMethodId) return { skipped: "no_card" };

  const { data: billing } = await admin
    .from("agreement_billing")
    .select("*")
    .eq("agreement_id", agreementId)
    .maybeSingle();
  if (!billing || billing.stripe_account_id !== accountId) return { skipped: "unknown_agreement" };
  if (billing.status === "canceled") return { skipped: "canceled" };
  const { data: agreement } = await admin
    .from("service_agreements")
    .select("id,title,status,starts_on,billing_starts_on,setup_amount,recurring_amount,billing_frequency,member_id,members!inner(first_name,last_name,organization_id)")
    .eq("id", agreementId)
    .single();
  const member: any = agreement?.members;

  const pm: any = await stripe.paymentMethods.retrieve(paymentMethodId, {}, opts);
  await stripe.customers.update(
    billing.stripe_customer_id,
    { invoice_settings: { default_payment_method: paymentMethodId } },
    opts,
  );
  const card = {
    stripe_payment_method_id: paymentMethodId,
    card_brand: pm?.card?.brand || pm?.type || null,
    card_last4: pm?.card?.last4 || null,
    card_exp: pm?.card ? `${String(pm.card.exp_month).padStart(2, "0")}/${String(pm.card.exp_year).slice(-2)}` : null,
    last_error: null,
    updated_at: new Date().toISOString(),
  };

  // Card update on a plan that is already billing (or whose first payment was
  // declined, which may have no subscription at all): switch the card and
  // retry anything unpaid.
  if (billing.stripe_subscription_id || ["past_due", "active"].includes(billing.status)) {
    if (billing.stripe_subscription_id)
      await stripe.subscriptions.update(
        billing.stripe_subscription_id,
        { default_payment_method: paymentMethodId },
        opts,
      );
    const open = await stripe.invoices.list(
      { customer: billing.stripe_customer_id, status: "open", limit: 10 },
      opts,
    );
    for (const invoice of open.data)
      await stripe.invoices.pay(invoice.id!, { payment_method: paymentMethodId }, opts).catch((e: any) =>
        console.error("retry after card update failed", invoice.id, e?.message),
      );
    await admin.from("agreement_billing").update(card).eq("agreement_id", agreementId);
    return { updated_card: true };
  }

  // First card: claim the row so two callers never start two subscriptions.
  const { data: claimed } = await admin
    .from("agreement_billing")
    .update({ ...card, status: "activating" })
    .eq("agreement_id", agreementId)
    .eq("status", "card_needed")
    .select("agreement_id")
    .maybeSingle();
  if (!claimed) return { skipped: "already_started" };

  try {
    const plan = billingPlan(agreement, today(await orgTimeZone(admin, member?.organization_id)), { setupPaid: await setupAlreadyPaid(admin, agreementId) });
    const fee = platformFeePercent();
    const meta = {
      agreement_id: agreementId,
      organization_id: billing.organization_id,
      member_id: billing.member_id,
    };
    const product = await stripe.products.create(
      { name: agreement?.title || "Service plan", metadata: meta },
      { ...opts, idempotencyKey: `rewash-product-${agreementId}-${setupIntent.id}` },
    );

    // First payment, charged now.
    let firstFailed = false;
    if (plan.setupCents > 0) {
      const invoice: any = await stripe.invoices.create(
        {
          customer: billing.stripe_customer_id,
          collection_method: "charge_automatically",
          auto_advance: true,
          pending_invoice_items_behavior: "exclude",
          default_payment_method: paymentMethodId,
          description: `${agreement?.title || "Service plan"}: first payment`,
          metadata: { ...meta, kind: "setup" },
          ...(fee ? { application_fee_amount: Math.round((plan.setupCents * fee) / 100) } : {}),
        },
        { ...opts, idempotencyKey: `rewash-setup-invoice-${agreementId}-${setupIntent.id}` },
      );
      await stripe.invoiceItems.create(
        {
          customer: billing.stripe_customer_id,
          invoice: invoice.id,
          amount: plan.setupCents,
          currency: "usd",
          description: "First payment",
        },
        { ...opts, idempotencyKey: `rewash-setup-item-${agreementId}-${setupIntent.id}` },
      );
      await stripe.invoices.finalizeInvoice(invoice.id, { auto_advance: true }, opts);
      await stripe.invoices.pay(invoice.id, { payment_method: paymentMethodId }, opts).catch((e: any) => {
        // The payment row is recorded by the invoice.payment_failed webhook;
        // the plan must still end up past due (not "active") below.
        firstFailed = true;
        console.error("first payment declined", invoice.id, e?.message);
      });
    }

    // Recurring plan.
    let subscription: any = null;
    if (plan.recurringCents > 0) {
      subscription = await stripe.subscriptions.create(
        {
          customer: billing.stripe_customer_id,
          default_payment_method: paymentMethodId,
          items: [
            {
              price_data: {
                currency: "usd",
                product: product.id,
                unit_amount: plan.recurringCents,
                recurring: {
                  interval: plan.cadence.interval as "month" | "year",
                  interval_count: plan.cadence.interval_count,
                },
              },
            },
          ],
          ...(plan.recurringStartsNow ? {} : { trial_end: unixNoon(plan.firstRecurringOn!) }),
          payment_behavior: "allow_incomplete",
          metadata: meta,
          description: agreement?.title || "Service plan",
          ...(fee ? { application_fee_percent: fee } : {}),
        },
        { ...opts, idempotencyKey: `rewash-subscription-${agreementId}-${setupIntent.id}` },
      );
    }

    const status = firstFailed ? "past_due" : subscription ? billingStatusFromStripe(subscription.status) : "active";
    await admin
      .from("agreement_billing")
      .update({
        status,
        stripe_subscription_id: subscription?.id || null,
        setup_amount: plan.setupCents / 100,
        recurring_amount: plan.recurringCents / 100,
        billing_frequency: agreement?.billing_frequency || "monthly",
        first_recurring_on: plan.firstRecurringOn,
        next_payment_on: subscription ? nextPaymentOn(subscription) : null,
        activated_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("agreement_id", agreementId);
    await notifyCompany(
      admin,
      billing.organization_id,
      "payment_setup",
      `${memberName(member)} added a card`,
      [
        plan.setupCents ? `First payment ${dollars(plan.setupCents)} charged now.` : "",
        plan.setupPaid ? `First payment ${dollars(plan.planSetupCents)} was already paid, so nothing was charged today.` : "",
        plan.recurringCents
          ? `${dollars(plan.recurringCents)} per ${plan.cadence.label} from ${plan.firstRecurringOn}.`
          : "",
      ].filter(Boolean).join(" "),
      billing.member_id,
      `payment_setup:${agreementId}`,
    );
    return { activated: true, status };
  } catch (error: any) {
    await admin
      .from("agreement_billing")
      .update({ status: "card_needed", last_error: String(error?.message || error).slice(0, 500) })
      .eq("agreement_id", agreementId);
    throw error;
  }
}

/** The next date the subscription charges. */
export function nextPaymentOn(subscription: any) {
  if (!subscription || ["canceled", "incomplete_expired"].includes(subscription.status)) return null;
  if (subscription.status === "trialing" && subscription.trial_end) return isoFromUnix(subscription.trial_end);
  const end =
    subscription.items?.data?.[0]?.current_period_end ?? subscription.current_period_end ?? null;
  return isoFromUnix(end);
}

/** Make sure the agreement has a billing row and a Stripe customer on the company account. */
export async function ensureBilling(admin: Admin, agreement: any, member: any, accountId: string) {
  const stripe = stripeClient();
  let { data: billing } = await admin
    .from("agreement_billing")
    .select("*")
    .eq("agreement_id", agreement.id)
    .maybeSingle();
  if (billing && billing.stripe_account_id && billing.stripe_account_id !== accountId) {
    // The company reconnected Stripe (or moved from test to live): start over
    // on the new account unless this plan is already billing there.
    if (!["card_needed", "canceled"].includes(billing.status))
      throw new Error("This plan is billed on a different Stripe account.");
    billing = { ...billing, stripe_customer_id: null };
  }
  if (!billing?.stripe_customer_id) {
    const customer = await stripe.customers.create(
      {
        email: member.email || undefined,
        name: `${member.first_name || ""} ${member.last_name || ""}`.trim() || undefined,
        phone: member.phone || undefined,
        metadata: { member_id: member.id, agreement_id: agreement.id },
      },
      { stripeAccount: accountId, idempotencyKey: `rewash-customer-${agreement.id}-${accountId}` },
    );
    const row = {
      agreement_id: agreement.id,
      organization_id: member.organization_id,
      member_id: member.id,
      status: billing?.status && billing.status !== "canceled" ? billing.status : "card_needed",
      stripe_account_id: accountId,
      stripe_customer_id: customer.id,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await admin
      .from("agreement_billing")
      .upsert(row, { onConflict: "agreement_id" })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    billing = data;
  }
  return billing;
}

export const dollarsText = dollars;
export const memberLabel = memberName;
