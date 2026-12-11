-- Route order for a day: the order a technician drives that day's stops.
-- One row per company, day and route (a technician's name, lower-cased with
-- single spaces, or 'unassigned'). stops is an ordered list of
-- "<kind>:<id>" keys (visit, touchup or job). Stops added to the day later
-- slot in by booked time, so nothing here has to change when a visit moves.
-- Booked times are never changed by a route order.
--
-- Office staff read and write their own company's rows directly. Technicians
-- read and save only their own route, through the route-plan edge function.

create table if not exists public.route_orders (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  route_day date not null,
  route_key text not null,
  stops jsonb not null default '[]'::jsonb,
  -- 'optimized' or 'manual': what last set the order.
  source text not null default 'manual' check (source in ('optimized', 'manual')),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (organization_id, route_day, route_key)
);

alter table public.route_orders enable row level security;

drop policy if exists route_orders_staff on public.route_orders;
create policy route_orders_staff on public.route_orders
  for all to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner())
  with check (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());

grant select, insert, update, delete on public.route_orders to authenticated;
grant all on public.route_orders to service_role;
