-- More than one service plan per company.
--
-- Each company keeps its default plan (Settings > Service templates) and can
-- add more on the Plans screen, like "House wash, twice a year": the plan's
-- services, how many visits a year (1-4), when they happen, and its price.
--
--   * service_plans: the company's extra plans.
--   * service_agreements.service_plan_id: the plan an agreement was made from
--     (null = the default plan, as before).
--   * service_agreements.visit_spacing_months: for plans whose visits are
--     spread evenly from the start date (2 a year = 6 months apart). Null =
--     visits follow the calendar quarters as before.
--   * care_create_service_year: for agreements made from a plan, only the
--     quarters that have services get a visit, so a twice-a-year plan gets 2
--     visits, not 4 with 2 empty. Default-plan agreements are unchanged.
--   * The next service year now starts when the LAST visit of the year is
--     done (it was "visit 4", which a 2-visit plan never has).
--
-- Run once in the Supabase SQL editor after 20261221100000_business_features.sql.
-- Safe to run again.

create table if not exists public.service_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  description text,
  visits_per_year smallint not null default 2 check (visits_per_year between 1 and 4),
  -- 'spread': visits evenly spaced from the start date.
  -- 'seasons': visits in the calendar quarters listed in seasons (1-4).
  timing text not null default 'spread' check (timing in ('spread','seasons')),
  seasons smallint[] not null default '{}',
  -- [{ "name": "House wash", "visits": [] }]; visits = which visits (1..N)
  -- include the service; empty = every visit.
  services jsonb not null default '[]'::jsonb check (jsonb_typeof(services) = 'array'),
  visit_names text[] not null default '{}',
  -- 'flat': recurring_amount for every home. 'size': size_tiers by sq ft.
  pricing text not null default 'flat' check (pricing in ('flat','size')),
  billing_frequency text not null default 'monthly' check (billing_frequency in ('monthly','quarterly','annual')),
  recurring_amount numeric(10,2) check (recurring_amount is null or recurring_amount >= 0),
  setup_amount numeric(10,2) not null default 0 check (setup_amount >= 0),
  size_tiers jsonb not null default '[]'::jsonb check (jsonb_typeof(size_tiers) = 'array'),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists service_plans_org_idx on public.service_plans (organization_id, active, sort_order);

alter table public.service_plans enable row level security;
drop policy if exists service_plans_staff_read on public.service_plans;
create policy service_plans_staff_read on public.service_plans
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
drop policy if exists service_plans_admin_write on public.service_plans;
create policy service_plans_admin_write on public.service_plans
  for all to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  );
grant select, insert, update, delete on public.service_plans to authenticated;

alter table public.service_agreements
  add column if not exists service_plan_id uuid references public.service_plans(id) on delete set null,
  add column if not exists visit_spacing_months smallint;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'service_agreements_visit_spacing_check') then
    alter table public.service_agreements
      add constraint service_agreements_visit_spacing_check
      check (visit_spacing_months is null or visit_spacing_months in (3, 4, 6, 12));
  end if;
end $$;

-- Members accepting their agreement in the portal can't change these.
create or replace function public.care_guard_agreement_plan_columns()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce((select auth.jwt()->'app_metadata'->>'role') = 'admin', false)
     or coalesce((select auth.role()) = 'service_role', false) then
    return new;
  end if;
  new.service_plan_id := old.service_plan_id;
  new.visit_spacing_months := old.visit_spacing_months;
  return new;
end $$;
drop trigger if exists service_agreements_guard_plan_columns on public.service_agreements;
create trigger service_agreements_guard_plan_columns before update on public.service_agreements
for each row execute function public.care_guard_agreement_plan_columns();

create or replace function public.care_create_service_year(p_member_id uuid, p_property_id uuid, p_service_year integer)
returns void language plpgsql set search_path = '' as $$
declare
  loop_number integer; visit_number integer := 0; v_visit_id uuid; v_inserted boolean; v_quarter integer; v_due date;
  v_slot timestamptz; v_tech text; agreement_schedule jsonb; agreement_start date;
  v_plan_id uuid; v_spacing integer;
  visit_titles constant text[] := array['Initial Visit','Second Visit','Third Visit','Fourth Visit'];
begin
  select a.service_schedule, coalesce(a.starts_on, a.accepted_at::date, current_date), a.service_plan_id, a.visit_spacing_months
    into agreement_schedule, agreement_start, v_plan_id, v_spacing
    from public.service_agreements a
   where a.member_id = p_member_id and a.status = 'accepted'
   order by a.accepted_at desc nulls last, a.created_at desc limit 1;
  if agreement_schedule is null then return; end if;

  for loop_number in 1..4 loop
    v_quarter := public.care_plan_quarter(agreement_start, loop_number);
    -- Plans with fewer than 4 visits: a quarter with no services gets no visit.
    if v_plan_id is not null and not exists (
      select 1 from jsonb_each(agreement_schedule) entry(key, value)
       where entry.key <> '_labels' and jsonb_typeof(entry.value) = 'array' and entry.value @> to_jsonb(v_quarter)
    ) then
      continue;
    end if;
    visit_number := visit_number + 1;
    if v_plan_id is not null and v_spacing is not null then
      v_due := (agreement_start + make_interval(months => ((p_service_year - 1) * 12) + ((visit_number - 1) * v_spacing)))::date;
    else
      v_due := (agreement_start + make_interval(months => ((p_service_year - 1) * 12) + ((loop_number - 1) * 3)))::date;
    end if;
    select s.slot_start, s.technician into v_slot, v_tech
      from public.care_balanced_visit_slot(p_member_id, p_property_id, v_due) s;

    insert into public.visits(member_id, property_id, service_year, quarter, calendar_quarter, title,
                              scheduled_start, scheduled_end, technician_name, status)
    values (p_member_id, p_property_id, p_service_year, visit_number, v_quarter, visit_titles[visit_number],
            v_slot, v_slot + interval '2 hours', v_tech, 'scheduled')
    on conflict(member_id, service_year, quarter) do update set property_id = excluded.property_id, title = excluded.title
    returning id, (xmax = 0) into v_visit_id, v_inserted;

    -- Only a new visit, or one with an empty checklist, gets the plan's
    -- services. An existing checklist may hold staff changes and is kept.
    if v_inserted or not exists (select 1 from public.visit_services where visit_id = v_visit_id) then
      update public.visits set calendar_quarter = v_quarter where id = v_visit_id;
      insert into public.visit_services(visit_id, service_name, sort_order)
      select v_visit_id, entry.key, row_number() over (order by entry.ordinality) - 1
        from jsonb_each(agreement_schedule) with ordinality as entry(key, value, ordinality)
       where entry.key <> '_labels' and jsonb_typeof(entry.value) = 'array' and entry.value @> to_jsonb(v_quarter)
      on conflict(visit_id, service_name) do nothing;
    end if;
  end loop;
end $$;

-- Start the next service year when the last visit of this one is done.
create or replace function public.care_roll_service_year_after_fourth_visit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed'
     and new.quarter = (select max(v.quarter) from public.visits v
                         where v.member_id = new.member_id and v.service_year = new.service_year)
     and exists (select 1 from public.memberships ms where ms.member_id = new.member_id and ms.status = 'active')
     and exists (select 1 from public.service_agreements a where a.member_id = new.member_id and a.status = 'accepted') then
    perform public.care_create_service_year(new.member_id, new.property_id, new.service_year + 1);
    update public.memberships set current_year = greatest(current_year, new.service_year + 1) where member_id = new.member_id;
  end if;
  return new;
end $$;

revoke all on function public.care_create_service_year(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.care_roll_service_year_after_fourth_visit() from public, anon, authenticated;
revoke all on function public.care_guard_agreement_plan_columns() from public, anon, authenticated;
