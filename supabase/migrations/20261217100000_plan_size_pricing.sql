-- Service plan prices by home size, and one-time customers kept apart from members.
-- Run after 20261216100000_estimates_jobs_invoices.sql. Safe to run more than once.
--
--   * organization_sales_settings.plan_size_tiers: each company's price per
--     home-size tier ({min, max, monthly}; max null = and up; monthly null =
--     "quote needed"). Starts with the ReWash price sheet.
--   * organization_sales_settings.plan_prepay_months: how many months the
--     first service payment covers (3 = first payment is 3 months up front).
--   * organization_sales_settings.plan_services: what the plan includes
--     ([{name, times_per_year}]). Empty = use the agreement template.
--   * service_agreements.prepaid_months: months the first payment covers, so
--     monthly billing starts after them instead of after one month.
--   * members.customer_type: 'member' (plan member) or 'one_time' (a customer
--     with one-time work only). Signing a plan makes them a member.

alter table public.organization_sales_settings
  add column if not exists plan_size_tiers jsonb not null default '[
    {"min": 0, "max": 1999, "monthly": 180},
    {"min": 2000, "max": 2499, "monthly": 200},
    {"min": 2500, "max": 2999, "monthly": 220},
    {"min": 3000, "max": 3499, "monthly": 240},
    {"min": 3500, "max": 3999, "monthly": 260},
    {"min": 4000, "max": 4499, "monthly": 280},
    {"min": 4500, "max": null, "monthly": null}
  ]'::jsonb,
  add column if not exists plan_prepay_months integer not null default 3,
  add column if not exists plan_services jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'organization_sales_settings_prepay_check') then
    alter table public.organization_sales_settings
      add constraint organization_sales_settings_prepay_check check (plan_prepay_months between 0 and 12);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'organization_sales_settings_tiers_check') then
    alter table public.organization_sales_settings
      add constraint organization_sales_settings_tiers_check check (jsonb_typeof(plan_size_tiers) = 'array');
  end if;
end $$;

alter table public.service_agreements
  add column if not exists prepaid_months integer not null default 0;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'service_agreements_prepaid_months_check') then
    alter table public.service_agreements
      add constraint service_agreements_prepaid_months_check check (prepaid_months between 0 and 12);
  end if;
end $$;

alter table public.members
  add column if not exists customer_type text not null default 'member';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'members_customer_type_check') then
    alter table public.members
      add constraint members_customer_type_check check (customer_type in ('member','one_time'));
  end if;
end $$;
create index if not exists members_org_customer_type_idx on public.members (organization_id, customer_type);

-- A one-time customer who signs a plan becomes a member.
create or replace function private.care_member_on_plan_accept()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'accepted' and (tg_op = 'INSERT' or old.status is distinct from 'accepted') then
    update public.members
       set customer_type = 'member'
     where id = new.member_id and customer_type = 'one_time';
  end if;
  return new;
end;
$$;
revoke all on function private.care_member_on_plan_accept() from public;

drop trigger if exists care_member_on_plan_accept on public.service_agreements;
create trigger care_member_on_plan_accept
  after insert or update of status on public.service_agreements
  for each row execute function private.care_member_on_plan_accept();
