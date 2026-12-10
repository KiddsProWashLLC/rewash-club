// Billing for one agreement, used by the public agreement page, the member
// portal and the admin agreement drawer.
//
// Deployed with --no-verify-jwt: the public agreement page calls it with only
// the publishable key, so this function checks every caller itself.
//
// Who can call it:
//   - the customer with the secure agreement link (body.token)
//   - the signed-in member who owns the agreement
//   - company staff (owners/admins for card links and stopping billing)
//
// Actions:
//   status    -> { enabled, needs_card, billing, plan, payments }
//   checkout  -> { url }  Stripe Checkout page to add (or replace) a card
//   confirm   -> finishes card setup right after Checkout returns
//   cancel    -> stops billing (owners/admins)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, cors, json } from "../_shared/messaging.ts";
import { billingPlan } from "../_shared/billing-schedule.mjs";
import {
  companyUser,
  completeCardSetup,
  dollarsText,
  ensureBilling,
  fail,
  readyPaymentAccount,
  stripeClient,
  stripeConfigured,
  today,
} from "../_shared/stripe.ts";

const hash = async (token: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))))
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");

const AGREEMENT_FIELDS =
  "id,title,status,starts_on,billing_starts_on,setup_amount,recurring_amount,billing_frequency,public_token_expires_at,member_id,members!inner(id,auth_user_id,first_name,last_name,email,phone,organization_id,organizations!inner(id,name,slug,program_name,custom_domain))";

const fmtDate = (iso: string | null) =>
  iso
    ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })
    : "";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = adminClient();
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "status");

    // 1. Find the agreement and check who is asking.
    let agreement: any = null,
      via: "token" | "member" | "staff" = "token",
      staffRole = "";
    if (body.token) {
      const token = String(body.token);
      if (token.length < 32) return fail("This agreement link is invalid.", 400);
      const { data } = await admin
        .from("service_agreements")
        .select(AGREEMENT_FIELDS)
        .eq("public_token_hash", await hash(token))
        .maybeSingle();
      if (!data) return fail("This agreement link is invalid or has been replaced.", 404);
      if (data.public_token_expires_at && new Date(data.public_token_expires_at) < new Date())
        return fail("This agreement link has expired. Please ask the company to resend it.", 410);
      agreement = data;
    } else {
      const { data } = await admin
        .from("service_agreements")
        .select(AGREEMENT_FIELDS)
        .eq("id", String(body.agreement_id || ""))
        .maybeSingle();
      if (!data) return fail("Agreement not found.", 404);
      const member: any = data.members;
      const who = await companyUser(admin, req, member.organization_id);
      if (!who) return fail("Please sign in again.", 401);
      if (who.role) {
        via = "staff";
        staffRole = who.role;
      } else if (member.auth_user_id && member.auth_user_id === who.user.id) via = "member";
      else return fail("You do not have access to this agreement.", 403);
      agreement = data;
    }
    const member: any = agreement.members,
      org: any = member.organizations;

    const account = stripeConfigured() ? await readyPaymentAccount(admin, org.id) : null;
    const enabled = Boolean(account?.charges_enabled);
    const plan = billingPlan(agreement, today());
    const loadBilling = async () => {
      const { data } = await admin
        .from("agreement_billing")
        .select("status,card_brand,card_last4,card_exp,first_recurring_on,next_payment_on,last_error,activated_at,canceled_at,setup_amount,recurring_amount,billing_frequency")
        .eq("agreement_id", agreement.id)
        .maybeSingle();
      return data;
    };

    // 2. Status.
    if (action === "status") {
      const billing = await loadBilling();
      const { data: payments } = await admin
        .from("payments")
        .select("id,kind,amount,status,description,failure_message,hosted_invoice_url,paid_at,created_at")
        .eq("agreement_id", agreement.id)
        .order("created_at", { ascending: false })
        .limit(24);
      return json({
        enabled,
        needs_card:
          enabled &&
          plan.chargesAnything &&
          agreement.status === "accepted" &&
          (!billing || ["card_needed", "past_due"].includes(billing.status)),
        billing,
        plan: {
          setup_cents: plan.setupCents,
          recurring_cents: plan.recurringCents,
          first_recurring_on: plan.firstRecurringOn,
          recurring_starts_now: plan.recurringStartsNow,
          due_now_cents: plan.dueNowCents,
          period: plan.cadence.label,
        },
        payments: payments || [],
      });
    }

    // 3. Stop billing (company owners/admins).
    if (action === "cancel") {
      if (via !== "staff" || !["owner", "admin"].includes(staffRole))
        return fail("Only the company owner or an admin can stop billing.", 403);
      const { data: billing } = await admin
        .from("agreement_billing")
        .select("*")
        .eq("agreement_id", agreement.id)
        .maybeSingle();
      if (!billing) return fail("This plan has no billing to stop.", 409);
      if (billing.stripe_subscription_id && billing.status !== "canceled")
        await stripeClient().subscriptions.cancel(billing.stripe_subscription_id, {}, { stripeAccount: billing.stripe_account_id });
      await admin
        .from("agreement_billing")
        .update({ status: "canceled", canceled_at: new Date().toISOString(), next_payment_on: null, updated_at: new Date().toISOString() })
        .eq("agreement_id", agreement.id);
      await admin.from("service_agreement_events").insert({
        agreement_id: agreement.id,
        event_type: "billing_canceled",
        actor_type: "admin",
        note: "Recurring billing stopped.",
      });
      return json({ canceled: true, billing: await loadBilling() });
    }

    if (!enabled)
      return fail(`${org.name} isn't taking card payments online yet.`, 409, "payments_off");
    if (agreement.status !== "accepted")
      return fail("Accept the agreement before adding a card.", 409);

    // 4. Finish card setup after Checkout.
    if (action === "confirm") {
      const sessionId = String(body.session_id || "");
      if (!sessionId.startsWith("cs_")) return fail("Missing checkout session.", 400);
      const session: any = await stripeClient().checkout.sessions.retrieve(
        sessionId,
        { expand: ["setup_intent"] },
        { stripeAccount: account!.stripe_account_id },
      );
      if (session.metadata?.agreement_id !== agreement.id)
        return fail("That payment session belongs to a different agreement.", 403);
      const result = await completeCardSetup(admin, account!.stripe_account_id, session);
      return json({ ...result, billing: await loadBilling() });
    }

    // 5. Start Checkout to add or replace a card.
    if (action === "checkout") {
      if (!plan.chargesAnything) return fail("This plan has nothing to charge.", 409);
      let { data: existing } = await admin
        .from("agreement_billing")
        .select("status")
        .eq("agreement_id", agreement.id)
        .maybeSingle();
      if (existing?.status === "canceled") {
        if (via !== "staff") return fail(`Billing for this plan was stopped. Contact ${org.name}.`, 409);
        // Staff restarting billing: start fresh.
        await admin
          .from("agreement_billing")
          .update({ status: "card_needed", stripe_subscription_id: null, canceled_at: null, next_payment_on: null })
          .eq("agreement_id", agreement.id);
        existing = { status: "card_needed" };
      }
      if (existing?.status === "activating")
        return fail("Your card is being set up. Refresh in a moment.", 409);
      const billing = await ensureBilling(admin, agreement, member, account!.stripe_account_id);
      const replacing = Boolean(billing.stripe_subscription_id);

      const base = String(Deno.env.get("APP_BASE_URL") || "https://app.rewashclub.com").replace(/\/$/, "");
      let origin = base;
      try {
        const asked = new URL(String(body.origin || ""));
        const allowed = [new URL(base).hostname, org.custom_domain, "localhost"].filter(Boolean);
        if (allowed.includes(asked.hostname)) origin = asked.origin;
      } catch {}
      const back =
        via === "token" && body.token
          ? `${origin}/agreement?token=${encodeURIComponent(String(body.token))}`
          : `${origin}/portal/${encodeURIComponent(org.slug)}?open=agreements&agreement=${agreement.id}`;
      const sep = back.includes("?") ? "&" : "?";

      const lines = replacing
        ? [`Your new card will be used for your ${org.program_name} payments going forward.`]
        : [
            plan.setupCents ? `You'll be charged ${dollarsText(plan.setupCents)} today for your first payment.` : "",
            plan.recurringCents
              ? plan.recurringStartsNow
                ? `${dollarsText(plan.recurringCents)} per ${plan.cadence.label} starts today.`
                : `Then ${dollarsText(plan.recurringCents)} per ${plan.cadence.label} starting ${fmtDate(plan.firstRecurringOn)}.`
              : "",
            "Cancel any time under the terms of your agreement.",
          ];
      const session = await stripeClient().checkout.sessions.create(
        {
          mode: "setup",
          currency: "usd",
          allowed_payment_method_types: ["card"],
          customer: billing.stripe_customer_id,
          success_url: `${back}${sep}payment=done&session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${back}${sep}payment=cancelled`,
          metadata: { agreement_id: agreement.id, organization_id: org.id, member_id: member.id },
          setup_intent_data: {
            description: `${org.name}: ${agreement.title}`,
            metadata: { agreement_id: agreement.id },
          },
          custom_text: { submit: { message: lines.filter(Boolean).join(" ").slice(0, 1000) } },
        },
        { stripeAccount: account!.stripe_account_id },
      );
      if (via === "staff")
        await admin.from("service_agreement_events").insert({
          agreement_id: agreement.id,
          event_type: "payment_link",
          actor_type: "admin",
          note: replacing ? "Card update link created." : "Card setup link created.",
        });
      return json({ url: session.url, expires_at: session.expires_at });
    }

    return fail("Unknown action.", 400);
  } catch (error) {
    console.error(error);
    return fail(error instanceof Error ? error.message : "Payment request failed.", 500);
  }
});
