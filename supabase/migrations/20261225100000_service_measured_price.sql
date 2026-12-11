-- Price book: one service can have a flat price AND a per sq ft (or per
-- linear ft) price, plus the existing minimum. "Flat unless measured": the
-- flat price is used until the job is measured, then size x this rate.
-- Services with only a size price keep using unit = 'sqft' / 'linear_ft' and
-- base_price_cents, so nothing existing changes.
alter table public.organization_service_catalog
  add column if not exists measured_price_cents integer,
  add column if not exists measured_unit text;

alter table public.organization_service_catalog
  drop constraint if exists organization_service_catalog_measured_unit_check;
alter table public.organization_service_catalog
  add constraint organization_service_catalog_measured_unit_check
  check (measured_unit is null or measured_unit in ('sqft', 'linear_ft'));

alter table public.organization_service_catalog
  drop constraint if exists organization_service_catalog_measured_price_check;
alter table public.organization_service_catalog
  add constraint organization_service_catalog_measured_price_check
  check (measured_price_cents is null or measured_price_cents >= 0);

notify pgrst, 'reload schema';
