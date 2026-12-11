-- One Twilio subaccount per company, so one company being flagged or
-- suspended by Twilio/carriers can't stop texting for everyone else.
--
-- This table only records WHICH Twilio account each company uses. No auth
-- tokens are stored: the edge functions fetch a subaccount's token from
-- Twilio with the main account's credentials when they need it.
-- Browsers can't read or change this table at all (RLS on, no policies, no
-- grants); only the edge functions (service role) use it.

create table if not exists public.organization_twilio_accounts (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  -- The company's own subaccount (AC...). Null while it's on the main account.
  account_sid text unique,
  -- Companies that already had a number / carrier approval on the main
  -- account before subaccounts existed stay there until moved on purpose
  -- (moving a number to another account wipes its carrier approval).
  uses_main_account boolean not null default false,
  -- Set from the owner console (/rewash) to stop all texts for one company.
  texting_paused boolean not null default false,
  paused_reason text,
  paused_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organization_twilio_accounts_has_account
    check (uses_main_account or account_sid is not null),
  constraint organization_twilio_accounts_sid_format
    check (account_sid is null or account_sid ~ '^AC[0-9a-fA-F]{32}$')
);

alter table public.organization_twilio_accounts enable row level security;
revoke all on public.organization_twilio_accounts from anon, authenticated;
grant all on public.organization_twilio_accounts to service_role;

-- Existing companies that already have a number or a carrier registration
-- on the main account (Kidds ProWash) keep using it.
insert into public.organization_twilio_accounts (organization_id, uses_main_account)
select o.id, true
from public.organizations o
where exists (
    select 1 from public.organization_phone_numbers n
    where n.organization_id = o.id and n.status <> 'released'
  )
  or exists (
    select 1 from public.messaging_registrations r
    where r.organization_id = o.id
      and (r.provider_brand_sid is not null
        or r.provider_campaign_sid is not null
        or r.provider_customer_profile_sid is not null)
  )
on conflict (organization_id) do nothing;

-- Show what happened: one row per company with texting history.
select o.name, t.uses_main_account, t.account_sid
from public.organization_twilio_accounts t
join public.organizations o on o.id = t.organization_id
order by o.name;
