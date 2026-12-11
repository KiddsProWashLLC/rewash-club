// Client calls for Stripe payments (see supabase/functions/stripe-*).
import { supabase } from "./supabase";

export type BillingState = {
  enabled: boolean;
  needs_card: boolean;
  billing: null | {
    status: string;
    card_brand: string | null;
    card_last4: string | null;
    card_exp: string | null;
    first_recurring_on: string | null;
    next_payment_on: string | null;
    last_error: string | null;
    activated_at: string | null;
    canceled_at: string | null;
  };
  plan: {
    setup_cents: number;
    recurring_cents: number;
    first_recurring_on: string | null;
    recurring_starts_now: boolean;
    due_now_cents: number;
    period: string;
    setup_paid?: boolean;
    plan_setup_cents?: number;
  };
  payments: {
    id: string;
    kind: string;
    method?: string | null;
    amount: number;
    status: string;
    description: string | null;
    failure_message: string | null;
    hosted_invoice_url: string | null;
    paid_at: string | null;
    created_at: string;
  }[];
  customer_phone?: string | null;
  customer_first_name?: string | null;
};

/** Call an edge function and turn any failure into a readable message. */
export async function callFunction<T = any>(name: string, body: Record<string, unknown>): Promise<{ data?: T; error?: string }> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error || data?.error) {
    let message = data?.error || error?.message || "Something went wrong.";
    if (error && "context" in error) {
      try {
        const details = await (error as any).context.json();
        message = details?.error || message;
      } catch {}
    }
    return { error: message };
  }
  return { data: data as T };
}

export const billingCall = <T = any>(body: Record<string, unknown>) => callFunction<T>("stripe-billing", body);
export const connectCall = <T = any>(body: Record<string, unknown>) => callFunction<T>("stripe-connect", body);

export const cents = (value: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((value || 0) / 100);

export const longDate = (iso?: string | null) =>
  iso
    ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : "";

export const cardLabel = (b?: { card_brand: string | null; card_last4: string | null } | null) =>
  b?.card_last4 ? `${(b.card_brand || "Card").replace(/^./, (c) => c.toUpperCase())} ending ${b.card_last4}` : "";

/** Read and clear ?payment=done&session_id=... after Stripe Checkout sends the customer back. */
export function takeCheckoutReturn(): { result: "done" | "cancelled"; sessionId: string } | null {
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  const result = url.searchParams.get("payment");
  if (result !== "done" && result !== "cancelled") return null;
  const sessionId = url.searchParams.get("session_id") || "";
  url.searchParams.delete("payment");
  url.searchParams.delete("session_id");
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  return { result, sessionId };
}
