-- Satellite measurements of a customer's property (driveway, patio, house,
-- fence...). Staff trace them on a satellite map from the customer's profile
-- or an estimate; they're saved per property and can fill estimate quantities.
-- Safe to run more than once.

-- Where the house is, saved the first time someone opens the map, so the
-- map and house photo don't have to look the address up again.
alter table public.properties add column if not exists latitude double precision;
alter table public.properties add column if not exists longitude double precision;

create table if not exists public.property_measurements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  label text not null default 'Area',
  kind text not null default 'area' check (kind in ('area', 'line')),
  -- Area shapes: square feet (flat, as seen from above) and the outline's length.
  square_feet numeric(12, 1),
  -- Line shapes: length in feet. Area shapes: perimeter in feet.
  linear_feet numeric(12, 1),
  -- [[lat, lng], ...] corners in order.
  path jsonb not null default '[]'::jsonb,
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists property_measurements_property_idx on public.property_measurements (property_id, created_at);
create index if not exists property_measurements_org_idx on public.property_measurements (organization_id);

-- A measurement must belong to the same company as the property's customer.
create or replace function private.care_measurement_same_company()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.properties p
    join public.members m on m.id = p.member_id
    where p.id = new.property_id and m.organization_id = new.organization_id
  ) then
    raise exception 'That property belongs to another company.' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists property_measurements_same_company on public.property_measurements;
create trigger property_measurements_same_company
  before insert or update on public.property_measurements
  for each row execute function private.care_measurement_same_company();

alter table public.property_measurements enable row level security;

drop policy if exists property_measurements_staff on public.property_measurements;
create policy property_measurements_staff on public.property_measurements
  for all to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );

grant select, insert, update, delete on public.property_measurements to authenticated;
