"use client";
// Settings > Billing: the company's ReWash Club subscription (what they pay
// ReWash Club for the CRM). Stripe Checkout starts the plan; the Stripe
// Customer Portal handles card changes, invoices and cancelling.
import "./crm-billing.css";
import { useEffect, useState } from "react";
import { Icon } from "./theme/icons";
import { Card, StatusPill } from "./theme/ui";
import { callFunction, longDate } from "./payments";
import { useIsNativeApp } from "./native-app";
import type { CrmAccess } from "../supabase/functions/_shared/crm-access.mjs";

export type CrmPlan = {
  key: string;
  name: string;
  description: string | null;
  monthly_price: number;
  member_limit: number | null;
  active: boolean;
  ready: boolean;
};
export type CrmSubscription = {
  exempt: boolean;
  status: string;
  plan_key: string | null;
  trial_ends_at: string | null;
  card_brand: string | null;
  card_last4: string | null;
  monthly_amount: number | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  past_due_since: string | null;
  canceled_at: string | null;
  has_customer: boolean;
};
export type CrmState = {
  configured: boolean;
  livemode: boolean;
  can_manage: boolean;
  platform_owner: boolean;
  subscription: CrmSubscription | null;
  access: CrmAccess;
  plans: CrmPlan[];
  active_members: number | null;
};

export const crmCall = <T = CrmState,>(body: Record<string, unknown>) => callFunction<T>("crm-billing", body);

const money = (n: number | null | undefined) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: Number(n) % 1 ? 2 : 0 }).format(Number(n || 0));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const cardText = (s: CrmSubscription) =>
  s.card_last4 ? `${(s.card_brand || "Card").replace(/^./, (c) => c.toUpperCase())} ending ${s.card_last4}` : null;

/** Load billing state, finishing a Checkout return (?crm_session=...) first. */
export async function loadCrmState(organizationId: string) {
  const params = new URLSearchParams(window.location.search);
  const session = params.get("crm_session");
  if (session) {
    params.delete("crm_session");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  }
  return crmCall({ action: session ? "sync" : "status", session_id: session || undefined, organization_id: organizationId });
}

/** Which plan fits the company's active member count (cheapest that fits). */
function suggestedPlan(plans: CrmPlan[], members: number | null) {
  const usable = plans.filter((p) => p.active && p.key !== "founder");
  const fits = usable
    .filter((p) => p.member_limit === null || members === null || members <= p.member_limit)
    .sort((a, b) => a.monthly_price - b.monthly_price);
  return fits[0]?.key || null;
}

export default function CrmBillingSettings({
  organizationId,
  state,
  onState,
  showToast,
}: {
  organizationId: string;
  state: CrmState | null;
  onState: (state: CrmState) => void;
  showToast: (message: string) => void;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(""),
    // Skip the rest of the free trial: texting number setup opens only on a paid plan.
    [startNow, setStartNow] = useState(false);
  // Apple doesn't allow buying this subscription inside the iPhone app, so
  // there it shows status only.
  const nativeApp = useIsNativeApp();

  useEffect(() => {
    if (state) return;
    void loadCrmState(organizationId).then(({ data, error }) => (error ? setError(error) : onState(data!)));
  }, [organizationId, state, onState]);

  const open = async (action: "checkout" | "portal", planKey?: string) => {
    setBusy(planKey || action);
    const { data, error } = await crmCall<{ url: string }>({
      action,
      plan_key: planKey,
      start_now: action === "checkout" && startNow ? true : undefined,
      organization_id: organizationId,
      origin: window.location.origin,
    });
    if (error || !data?.url) {
      setBusy("");
      return showToast(error || "Stripe could not be opened.");
    }
    window.location.assign(data.url);
  };

  const startPlanToday = async () => {
    const amount = money(state?.subscription?.monthly_amount ?? 0);
    if (!confirm(`End your free trial and start your plan today? Your card is charged ${amount} now, then monthly from today.`)) return;
    setBusy("start_now");
    const { data, error } = await crmCall({ action: "start_now", organization_id: organizationId });
    setBusy("");
    if (error || !data) return showToast(error || "Your plan couldn't be started.");
    onState(data);
    showToast(data.access.state === "active" ? "Your plan has started. Texting number setup is open." : "Your plan is starting. Refresh in a minute.");
  };

  if (error) return <div className="ds-alert-bad">{error}</div>;
  if (!state) return <p className="ds-note">Checking your subscription…</p>;

  const { subscription: sub, access, plans, can_manage } = state;
  const plan = plans.find((p) => p.key === sub?.plan_key);
  const members = state.active_members;
  const suggested = suggestedPlan(plans, members);
  const trialEnd = sub?.trial_ends_at ? longDate(sub.trial_ends_at) : null;
  const showPlans = !access.has_plan && access.state !== "exempt";
  const keepsTrial = access.state === "trial" && (access.days_left ?? 0) > 2;
  const over = plan?.member_limit != null && members != null && members > plan.member_limit;

  if (access.state === "exempt")
    return (
      <Card title="ReWash Club subscription">
        <div className="ds-card-body crm-status">
          <span className="crm-status-icon is-ok"><Icon name="check" size={20} /></span>
          <div>
            <h3>Complimentary workspace</h3>
            <p>Your company uses ReWash Club at no charge. There&apos;s nothing to pay.</p>
          </div>
        </div>
      </Card>
    );

  const headline =
    access.state === "trial"
      ? `Free trial: ${plural(access.days_left || 0, "day")} left`
      : access.state === "active"
        ? `${plan?.name || "ReWash Club"} plan`
        : access.state === "grace"
          ? "Your last payment didn't go through"
          : access.reason === "canceled"
            ? "Your subscription has ended"
            : access.reason === "payment_failed"
              ? "Your workspace is paused for an unpaid balance"
              : "Your free trial has ended";

  const detail =
    access.state === "trial" && access.has_plan
      ? `Your ${plan?.name || ""} plan starts on ${trialEnd} at ${money(sub?.monthly_amount ?? plan?.monthly_price)}/month. You won't be charged before then, and you can cancel any time.`
      : access.state === "trial" && nativeApp
        ? `Your trial runs until ${trialEnd}.`
        : access.state === "trial"
        ? `Your trial runs until ${trialEnd}. Choose a plan and add a card to keep going after that. You won't be charged until the trial ends.`
        : access.state === "active"
          ? sub?.cancel_at_period_end
            ? `Cancelled. You keep full access until ${longDate(sub.current_period_end)}, then the workspace pauses.`
            : `${money(sub?.monthly_amount ?? plan?.monthly_price)}/month. Next payment ${longDate(sub?.current_period_end)}.`
          : access.state === "grace"
            ? `Stripe will retry the card. Update it within ${plural(access.days_left || 0, "day")} to keep full access.`
            : access.reason === "payment_failed"
              ? "Update your card to pay the open invoice. Your data is safe, and everything comes back as soon as the payment goes through."
              : "Choose a plan to unlock your workspace again. Your members, agreements and history are all still here. Your customers' portal keeps working in the meantime.";

  return (
    <div className="ds-stack">
      <Card
        title={
          <>
            ReWash Club subscription
            {state.configured && !state.livemode && <span className="pay-test">Test mode</span>}
          </>
        }
        meta="What your company pays for ReWash Club"
      >
        <div className="ds-card-body">
          <div className="crm-status">
            <span className={`crm-status-icon ${access.locked || access.state === "grace" ? "is-bad" : access.state === "trial" ? "is-info" : "is-ok"}`}>
              <Icon name={access.locked || access.state === "grace" ? "alert" : access.state === "trial" ? "calendar" : "check"} size={20} />
            </span>
            <div>
              <h3>
                {headline}{" "}
                {sub?.status && sub.status !== "trialing" && <StatusPill status={sub.status} />}
              </h3>
              <p>{detail}</p>
              {sub && cardText(sub) && access.has_plan && <p className="crm-card-line"><Icon name="check" size={14} /> {cardText(sub)}</p>}
              {members !== null && (
                <p className={`crm-card-line ${over ? "crm-over" : ""}`}>
                  {plural(members, "active member")}
                  {plan?.member_limit != null && ` of ${plan.member_limit} on ${plan.name}`}
                  {over && ". You've outgrown this plan; switch to a bigger one in Manage billing."}
                </p>
              )}
              {nativeApp && can_manage && (
                <p className="ds-note">Subscription changes aren&apos;t available in the iPhone app.</p>
              )}
              {!nativeApp && can_manage && sub?.has_customer && (
                <div className="pay-actions">
                  <button className={`ds-btn ${access.state === "grace" || access.locked ? "ds-btn-primary" : ""}`} disabled={Boolean(busy)} onClick={() => open("portal")}>
                    {busy === "portal" ? "Opening…" : access.state === "grace" || access.reason === "payment_failed" ? "Update card" : "Manage billing"}
                  </button>
                  <small className="ds-note">Change card or plan, download invoices, or cancel.</small>
                </div>
              )}
              {!nativeApp && can_manage && access.state === "trial" && access.has_plan && (
                <div className="pay-actions crm-start-now">
                  <button className="ds-btn ds-btn-primary" disabled={Boolean(busy)} onClick={startPlanToday}>
                    {busy === "start_now" ? "Starting…" : "Start my plan today"}
                  </button>
                  <small className="ds-note">Ends the free trial now and unlocks texting number setup, which isn&apos;t available during the trial.</small>
                </div>
              )}
              {!can_manage && <p className="ds-note">Ask your company owner or an admin to manage billing.</p>}
            </div>
          </div>
        </div>
      </Card>

      {showPlans && !nativeApp && (
        <Card title="Choose a plan" meta={keepsTrial && !startNow ? `Free until ${trialEnd}` : "Billed monthly"}>
          <div className="ds-card-body">
            {!state.configured ? (
              <p className="ds-note">Billing isn&apos;t switched on yet. Nothing to do for now.</p>
            ) : (
              <div className="crm-plans">
                {plans
                  .filter((p) => p.active)
                  .map((p) => (
                    <article key={p.key} className={`crm-plan ${p.key === suggested ? "is-suggested" : ""} ${p.key === "founder" ? "is-founder" : ""}`}>
                      {p.key === "founder" ? (
                        <span className="crm-plan-tag">Founding price</span>
                      ) : p.key === suggested ? (
                        <span className="crm-plan-tag">Fits your size</span>
                      ) : null}
                      <h3>{p.name}</h3>
                      <p className="crm-price">
                        <b>{money(p.monthly_price)}</b>/month
                      </p>
                      <p className="crm-plan-copy">{p.description || (p.member_limit ? `Up to ${p.member_limit} active members` : "Unlimited members")}</p>
                      <button
                        className={`ds-btn ${p.key === suggested || p.key === "founder" ? "ds-btn-primary" : ""}`}
                        disabled={!can_manage || Boolean(busy)}
                        onClick={() => open("checkout", p.key)}
                      >
                        {busy === p.key ? "Opening Stripe…" : keepsTrial && !startNow ? "Start free trial" : `Choose ${p.name}`}
                      </button>
                    </article>
                  ))}
              </div>
            )}
            {keepsTrial && state.configured && (
              <label className="crm-start-toggle">
                <input type="checkbox" checked={startNow} onChange={(e) => setStartNow(e.target.checked)} />
                <span>
                  <b>Start my plan today</b> instead of {trialEnd}. Texting number setup isn&apos;t available during the free trial.
                </span>
              </label>
            )}
            <p className="ds-note crm-fine">
              {keepsTrial && !startNow
                ? `Add a card now and you won't be charged until ${trialEnd}. Cancel before then and you pay nothing.`
                : "Your card is charged today, then monthly. Cancel any time."}{" "}
              Have a promo code? Enter it on the Stripe page.
            </p>
          </div>
        </Card>
      )}
    </div>
  );
}
