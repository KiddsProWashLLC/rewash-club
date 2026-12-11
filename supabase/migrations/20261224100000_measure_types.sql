-- The company's own list of things they measure on satellite (Driveway,
-- Pool deck, Retaining wall...), each an area or a line, optionally linked to
-- a price book service for suggested prices. Null = the built-in list.
-- Safe to run more than once.
alter table public.organization_sales_settings add column if not exists measure_types jsonb;
