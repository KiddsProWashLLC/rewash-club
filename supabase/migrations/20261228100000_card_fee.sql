-- Card fee (surcharge) on one-time jobs.
--
--   organization_sales_settings.card_fee_percent: 0 = off, up to 3%.
--
-- Only one-time customers paying an invoice by card pay it. Plan members
-- never do (their subscriptions and invoices have no fee), and cash or check
-- never does. Admins change it in Price book > Estimates, plans and invoices.
--
-- Kidds ProWash starts at 3%, as Chase asked. Safe to run more than once.

alter table public.organization_sales_settings
  add column if not exists card_fee_percent numeric(4,2) not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'organization_sales_settings_card_fee_check') then
    alter table public.organization_sales_settings
      add constraint organization_sales_settings_card_fee_check check (card_fee_percent between 0 and 3);
  end if;
end $$;

insert into public.organization_sales_settings (organization_id, card_fee_percent)
select id, 3 from public.organizations where slug = 'kidds-prowash'
on conflict (organization_id) do update set card_fee_percent = 3, updated_at = now()
  where public.organization_sales_settings.card_fee_percent = 0;
