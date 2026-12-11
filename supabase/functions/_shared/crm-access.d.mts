export const TRIAL_DAYS: number;
export const GRACE_DAYS: number;
export type CrmAccessState = "exempt" | "trial" | "active" | "grace" | "locked";
export type CrmAccess = {
  state: CrmAccessState;
  locked: boolean;
  days_left: number | null;
  reason: "no_record" | "exempt" | "paid" | "canceling" | "trial_with_card" | "trial_no_card" | "payment_failed" | "trial_ended" | "canceled";
  has_plan: boolean;
};
export type CrmSubscriptionLike = {
  exempt?: boolean;
  status?: string;
  trial_ends_at?: string | null;
  stripe_subscription_id?: string | null;
  past_due_since?: string | null;
  current_period_end?: string | null;
  cancel_at_period_end?: boolean;
} | null;
export function storedStatus(stripeStatus: string): string;
export function crmAccess(sub: CrmSubscriptionLike, now?: number): CrmAccess;
export function checkoutTrialEnd(trialEndsAt: string | null | undefined, now?: number): number | null;
export function forStripeMode<T>(sub: T, livemode: boolean): T;
export type TextingSetupAccess = { ok: boolean; reason: "ok" | "trial" | "payment_failed" | "no_plan"; message: string };
export function textingSetupAccess(access: CrmAccess | null | undefined): TextingSetupAccess;
export const TEXTING_SETUP_LOCKED: "subscription_required";
