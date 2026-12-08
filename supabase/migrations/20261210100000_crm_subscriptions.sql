-- ReWash Club CRM subscriptions (Stripe Billing on the platform account).
--
-- Each company pays ReWash Club a monthly fee for the CRM. Every company gets a
-- 21-day free trial that starts when it is created. The owner adds a card in
-- Settings > Billing (Stripe Checkout); billing starts when the trial ends.
-- Kidd's ProWash (the platform company) is exempt, and the platform owner can
-- comp any company from the owner console.
--
-- This is separate from member billing (payment_accounts, agreement_billing),
-- which runs on each company's own connected Stripe account.
--
-- Only the edge functions (service role) write these tables.
-- Safe to run more than once.

begin;

-- 1. Plans ---------------------------------------------------------------------
-- Prices are edited in the owner console (/rewash). Turning a plan off hides
-- it from new signups; companies already on it keep their price. The server creates the
-- matching Stripe product and price, stored per mode in `stripe`:
--   {"test": {"product": "prod_...", "price": "price_...", "cents": 9900}, "live": {...}}
create table if not exists public.crm_plans (
  key text primary key,
  name text not null,
  description text,
  monthly_price numeric(10,2) not null check (monthly_price >= 0),
  member_limit integer check (member_limit is null or member_limit > 0),
  sort integer not null default 0,
  active boolean not null default true,
  stripe jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.crm_plans (key, name, description, monthly_price, member_limit, sort)
values
  ('founder', 'Founder', 'Founding company price, unlimited members, locked in', 99, null, 0),
  ('starter', 'Starter', 'Up to 50 active members', 99, 50, 1),
  ('growth', 'Growth', 'Up to 200 active members', 199, 200, 2),
  ('pro', 'Pro', 'Unlimited members', 349, null, 3)
on conflict (key) do nothing;

-- 2. One subscription row per company -------------------------------------------
create table if not exists public.crm_subscriptions (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  exempt boolean not null default false,
  status text not null default 'trialing'
    check (status in ('trialing','active','past_due','unpaid','paused','incomplete','canceled')),
  plan_key text references public.crm_plans(key) on delete set null,
  trial_ends_at timestamptz not null default (now() + interval '21 days'),
  livemode boolean not null default false,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  card_brand text,
  card_last4 text,
  monthly_amount numeric(10,2),
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  past_due_since timestamptz,
  canceled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists crm_subscriptions_status_idx on public.crm_subscriptions (status);

-- Existing companies: the trial starts now. Kidd's ProWash is exempt.
insert into public.crm_subscriptions (organization_id, exempt, trial_ends_at)
select o.id, o.slug = 'kidds-prowash', now() + interval '21 days'
from public.organizations o
on conflict (organization_id) do nothing;
update public.crm_subscriptions s set exempt = true
from public.organizations o
where o.id = s.organization_id and o.slug = 'kidds-prowash' and not s.exempt;

-- New companies get their row (and trial) automatically.
create or replace function private.crm_subscription_for_new_org()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.crm_subscriptions (organization_id, exempt, trial_ends_at)
  values (new.id, new.slug = 'kidds-prowash', now() + interval '21 days')
  on conflict (organization_id) do nothing;
  return new;
end;
$$;
drop trigger if exists organizations_crm_subscription on public.organizations;
create trigger organizations_crm_subscription
  after insert on public.organizations
  for each row execute function private.crm_subscription_for_new_org();

-- 3. Access rules (read only; writes go through the edge functions) --------------
alter table public.crm_plans enable row level security;
alter table public.crm_subscriptions enable row level security;

drop policy if exists crm_plans_read on public.crm_plans;
create policy crm_plans_read on public.crm_plans
  for select to authenticated using (true);

drop policy if exists crm_subscriptions_read on public.crm_subscriptions;
create policy crm_subscriptions_read on public.crm_subscriptions
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );

revoke all on public.crm_plans, public.crm_subscriptions from anon, authenticated;
grant select on public.crm_plans, public.crm_subscriptions to authenticated;

commit;
