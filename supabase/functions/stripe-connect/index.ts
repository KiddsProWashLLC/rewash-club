// Connects a company's own Stripe account (Stripe Connect) and reports its
// status for Settings > Payments. Company owners and admins only.
//
// Actions:
//   status   -> { configured, livemode, account }
//   onboard  -> { url }  Stripe-hosted signup / verification for the company
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, cors, json } from "../_shared/messaging.ts";
import {
  companyUser,
  fail,
  paymentAccount,
  refreshAccount,
  stripeClient,
  stripeConfigured,
  stripeLivemode,
} from "../_shared/stripe.ts";

const appOrigin = (requested: unknown) => {
  const fallback = String(Deno.env.get("APP_BASE_URL") || "https://app.rewashclub.com").replace(/\/$/, "");
  try {
    const url = new URL(String(requested || ""));
    if (url.protocol === "https:" || url.hostname === "localhost") return url.origin;
  } catch {}
  return fallback;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = adminClient();
    const body = await req.json().catch(() => ({}));
    const who = await companyUser(admin, req, body.organization_id ? String(body.organization_id) : undefined);
    if (!who?.role) return fail("Company admin access required.", 403);
    const organizationId = who.organizationId;
    const configured = stripeConfigured();

    if (body.action === "onboard") {
      if (!["owner", "admin"].includes(who.role))
        return fail("Only the company owner or an admin can connect Stripe.", 403);
      if (!configured)
        return fail("Stripe isn't switched on for ReWash Club yet. The platform owner needs to add the Stripe key.", 503, "not_configured");
      const stripe = stripeClient();
      let account = await paymentAccount(admin, organizationId);
      if (!account) {
        const { data: org } = await admin
          .from("organizations")
          .select("name,support_email")
          .eq("id", organizationId)
          .single();
        const created: any = await stripe.v2.core.accounts.create({
          display_name: org?.name || undefined,
          contact_email: org?.support_email || who.user.email || undefined,
          dashboard: "full",
          defaults: {
            responsibilities: { fees_collector: "stripe", losses_collector: "stripe" },
          },
          identity: { country: "US" },
          configuration: {
            merchant: { capabilities: { card_payments: { requested: true } } },
          },
          metadata: { organization_id: organizationId },
        } as any);
        const { data, error } = await admin
          .from("payment_accounts")
          .upsert(
            {
              organization_id: organizationId,
              stripe_account_id: created.id,
              livemode: stripeLivemode(),
              charges_enabled: false,
              details_submitted: false,
              requirements_due: 0,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "organization_id" },
          )
          .select("*")
          .single();
        if (error) return fail(`Stripe account was created but not saved: ${error.message}`, 500);
        account = data;
      }
      const origin = appOrigin(body.origin);
      const link: any = await stripe.v2.core.accountLinks.create({
        account: account.stripe_account_id,
        use_case: {
          type: "account_onboarding",
          account_onboarding: {
            refresh_url: `${origin}/admin#payments`,
            return_url: `${origin}/admin#payments`,
          },
        },
      } as any);
      return json({ url: link.url });
    }

    // status
    let account = configured ? await paymentAccount(admin, organizationId) : null;
    if (account) {
      try {
        account = (await refreshAccount(admin, organizationId, account.stripe_account_id)) || account;
      } catch (error) {
        console.error("Stripe account refresh failed", error);
      }
    }
    return json({
      configured,
      livemode: stripeLivemode(),
      can_manage: ["owner", "admin"].includes(who.role),
      account: account
        ? {
            stripe_account_id: account.stripe_account_id,
            charges_enabled: account.charges_enabled,
            details_submitted: account.details_submitted,
            requirements_due: account.requirements_due,
            livemode: account.livemode,
          }
        : null,
    });
  } catch (error) {
    console.error(error);
    return fail(error instanceof Error ? error.message : "Stripe request failed.", 500);
  }
});
