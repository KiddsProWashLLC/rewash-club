-- Saved plans: bill twice a year, and price a plan as a discount off the
-- one-time prices of its services.
--
--   billing_frequency  adds 'semiannual' (every 6 months) for plans,
--                      agreements and the estimate default.
--   pricing            adds 'discount': each service has a one-time price
--                      (services[].price), the plan takes discount_percent
--                      off the year, and first_charge is what the customer
--                      pays for the first cleaning when they sign.
--
-- Safe to run more than once.

alter table public.service_plans
  add column if not exists discount_percent numeric(5,2) not null default 0,
  add column if not exists first_charge numeric(10,2);

do $$
declare r record;
begin
  -- Drop the old frequency and pricing checks, whatever they were named.
  for r in
    select c.conrelid::regclass as tbl, c.conname
      from pg_constraint c
     where c.contype = 'c'
       and c.conrelid in ('public.service_plans'::regclass, 'public.service_agreements'::regclass, 'public.organization_sales_settings'::regclass)
       and (pg_get_constraintdef(c.oid) ilike '%quarterly%' or pg_get_constraintdef(c.oid) ilike '%''size''%')
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

alter table public.service_plans
  drop constraint if exists service_plans_discount_check,
  drop constraint if exists service_plans_first_charge_check;
alter table public.service_plans
  add constraint service_plans_billing_frequency_check check (billing_frequency in ('monthly','quarterly','semiannual','annual')),
  add constraint service_plans_pricing_check check (pricing in ('flat','size','discount')),
  add constraint service_plans_discount_check check (discount_percent between 0 and 90),
  add constraint service_plans_first_charge_check check (first_charge is null or first_charge >= 0);

alter table public.organization_sales_settings
  add constraint organization_sales_settings_plan_billing_frequency_check
  check (plan_billing_frequency in ('monthly','quarterly','semiannual','annual'));

alter table public.service_agreements
  add constraint service_agreements_billing_frequency_check
  check (billing_frequency is null or billing_frequency in ('monthly','quarterly','semiannual','annual'));
