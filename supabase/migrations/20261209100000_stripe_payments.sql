-- Stripe payments (Stripe Connect).
--
-- Each company connects its own Stripe account and is paid into it directly.
-- When a customer accepts an agreement they add a card; the first payment
-- (setup amount) is charged then, and the recurring amount is billed by a
-- Stripe subscription on the company's account.
--
-- Only the edge functions (service role) write these tables. Company staff can
-- read their own company's rows; members can read their own billing and
-- payments.
--
-- Safe to run more than once.

begin;

-- 1. Tables ------------------------------------------------------------------

-- The company's connected Stripe account.
create table if not exists public.payment_accounts (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  stripe_account_id text not null unique,
  livemode boolean not null default false,
  charges_enabled boolean not null default false,
  details_submitted boolean not null default false,
  requirements_due integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Billing for one agreement: the card on file and the Stripe subscription.
create table if not exists public.agreement_billing (
  agreement_id uuid primary key references public.service_agreements(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  status text not null default 'card_needed'
    check (status in ('card_needed','activating','active','past_due','paused','canceled')),
  stripe_account_id text,
  stripe_customer_id text,
  stripe_subscription_id text,
  stripe_payment_method_id text,
  card_brand text,
  card_last4 text,
  card_exp text,
  setup_amount numeric(10,2),
  recurring_amount numeric(10,2),
  billing_frequency text,
  first_recurring_on date,
  next_payment_on date,
  last_error text,
  activated_at timestamptz,
  canceled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists agreement_billing_org_idx on public.agreement_billing (organization_id, status);
create index if not exists agreement_billing_member_idx on public.agreement_billing (member_id);
create index if not exists agreement_billing_customer_idx on public.agreement_billing (stripe_customer_id);

-- Every charge attempt (one row per Stripe invoice).
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid references public.members(id) on delete set null,
  agreement_id uuid references public.service_agreements(id) on delete set null,
  stripe_account_id text,
  stripe_invoice_id text unique,
  kind text not null default 'recurring' check (kind in ('setup','recurring','other')),
  amount numeric(10,2) not null default 0,
  currency text not null default 'usd',
  status text not null check (status in ('paid','failed','open','void','refunded')),
  description text,
  failure_message text,
  hosted_invoice_url text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payments_org_created_idx on public.payments (organization_id, created_at desc);
create index if not exists payments_agreement_idx on public.payments (agreement_id, created_at desc);

-- Stripe webhook events already handled (Stripe can send an event twice).
create table if not exists public.stripe_webhook_events (
  id text primary key,
  type text not null,
  account text,
  received_at timestamptz not null default now()
);

-- Optional: the company can choose when recurring billing starts.
alter table public.service_agreements add column if not exists billing_starts_on date;

alter table public.payment_accounts enable row level security;
alter table public.agreement_billing enable row level security;
alter table public.payments enable row level security;
alter table public.stripe_webhook_events enable row level security;

-- 2. Access rules (read only; writes go through the edge functions) ----------

drop policy if exists payment_accounts_staff_read on public.payment_accounts;
create policy payment_accounts_staff_read on public.payment_accounts
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );

drop policy if exists agreement_billing_read on public.agreement_billing;
create policy agreement_billing_read on public.agreement_billing
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
    or member_id in (select m.id from public.members m where m.auth_user_id = (select auth.uid()))
  );

drop policy if exists payments_read on public.payments;
create policy payments_read on public.payments
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
    or member_id in (select m.id from public.members m where m.auth_user_id = (select auth.uid()))
  );

revoke all on public.payment_accounts, public.agreement_billing, public.payments, public.stripe_webhook_events from anon, authenticated;
grant select on public.payment_accounts, public.agreement_billing, public.payments to authenticated;

commit;
