-- Clear Stripe TEST-mode data when ReWash Club switches to live Stripe keys.
--
-- Run ONCE in the Supabase SQL editor, right after the live keys are saved and
-- BEFORE any company reconnects Stripe in live mode. It is not a migration and
-- never runs by itself.
--
-- What it does:
--   * Removes test card payments (they were never real money), so revenue
--     numbers and invoice balances only count real payments. Cash, check and
--     other payments you recorded by hand are kept.
--   * Puts plans that had a test card back to "card needed", so each customer
--     adds a real card. Plans whose billing was stopped stay stopped.
--   * Forgets each company's test Stripe account, so Settings > Payments shows
--     "Connect Stripe" again for a real (live) account.
--   * Puts companies that subscribed to ReWash Club with a test card back to
--     "no plan". Their 21-day trial date is kept; extend it in the owner
--     console if it has already run out.
--
-- Step 1: preview. Run this SELECT alone first and check the counts.
select
  (select count(*) from public.payment_accounts where not livemode)                       as test_stripe_accounts,
  (select count(*) from public.agreement_billing b
     join public.payment_accounts a on a.stripe_account_id = b.stripe_account_id
    where not a.livemode)                                                                  as plans_with_test_cards,
  (select count(*) from public.payments p
     join public.payment_accounts a on a.stripe_account_id = p.stripe_account_id
    where not a.livemode)                                                                  as test_payments,
  (select coalesce(sum(p.amount), 0) from public.payments p
     join public.payment_accounts a on a.stripe_account_id = p.stripe_account_id
    where not a.livemode and p.status = 'paid')                                            as test_dollars,
  (select count(*) from public.crm_subscriptions
    where not livemode and stripe_customer_id is not null)                                 as companies_with_test_crm_plan;

-- Step 2: the reset. Run everything below together.
begin;

create temp table rewash_test_accounts on commit drop as
  select stripe_account_id from public.payment_accounts where not livemode;

-- One-time invoices paid with a test card go back to unpaid by that amount.
update public.invoices i
set amount_paid = greatest(0, i.amount_paid - t.paid),
    status = case when i.status = 'paid' and i.amount_paid - t.paid < i.total then 'sent' else i.status end,
    paid_at = case when i.status = 'paid' and i.amount_paid - t.paid < i.total then null else i.paid_at end,
    paid_method = case when i.status = 'paid' and i.amount_paid - t.paid < i.total then null else i.paid_method end,
    stripe_checkout_session_id = null,
    stripe_payment_intent_id = null
from (
  select invoice_id, sum(amount) as paid
  from public.payments
  where invoice_id is not null and status = 'paid'
    and stripe_account_id in (select stripe_account_id from rewash_test_accounts)
  group by invoice_id
) t
where i.id = t.invoice_id;

delete from public.payments
where stripe_account_id in (select stripe_account_id from rewash_test_accounts);

update public.agreement_billing
set status = case when status = 'canceled' then 'canceled' else 'card_needed' end,
    stripe_account_id = null,
    stripe_customer_id = null,
    stripe_subscription_id = null,
    stripe_payment_method_id = null,
    card_brand = null,
    card_last4 = null,
    card_exp = null,
    first_recurring_on = null,
    next_payment_on = null,
    activated_at = null,
    last_error = null,
    updated_at = now()
where stripe_account_id in (select stripe_account_id from rewash_test_accounts);

delete from public.payment_accounts where not livemode;

update public.crm_subscriptions
set status = 'trialing',
    plan_key = null,
    stripe_customer_id = null,
    stripe_subscription_id = null,
    card_brand = null,
    card_last4 = null,
    monthly_amount = null,
    current_period_end = null,
    cancel_at_period_end = false,
    past_due_since = null,
    canceled_at = null,
    updated_at = now()
where not livemode and stripe_customer_id is not null;

commit;
