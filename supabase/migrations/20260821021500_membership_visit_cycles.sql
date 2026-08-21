alter table public.visits add column if not exists service_year integer not null default 1;
alter table public.visits drop constraint if exists visits_member_quarter_unique;
drop index if exists public.visits_member_quarter_unique;
alter table public.visits add constraint visits_service_year_check check (service_year >= 1);
alter table public.visits add constraint visits_member_year_sequence_unique unique (member_id, service_year, quarter);
create index if not exists visits_member_cycle_idx on public.visits(member_id, service_year, quarter);

create or replace function public.care_cycle_visit_at(p_start date, p_visit_number integer, p_service_year integer)
returns timestamptz language plpgsql immutable set search_path = '' as $$
declare visit_date date;
begin
  visit_date := (p_start + make_interval(months => ((p_service_year - 1) * 12) + ((p_visit_number - 1) * 3)))::date;
  if extract(isodow from visit_date) = 6 then visit_date := visit_date + 2;
  elsif extract(isodow from visit_date) = 7 then visit_date := visit_date + 1;
  end if;
  return make_timestamptz(extract(year from visit_date)::integer, extract(month from visit_date)::integer, extract(day from visit_date)::integer, 9, 0, 0, 'America/New_York');
end $$;

create or replace function public.care_create_service_year(p_member_id uuid, p_property_id uuid, p_service_year integer)
returns void language plpgsql set search_path = '' as $$
declare
  visit_number integer; visit_id uuid; agreement_schedule jsonb; agreement_start date;
  visit_titles constant text[] := array['Initial Visit','Second Visit','Third Visit','Fourth Visit'];
begin
  select a.service_schedule, coalesce(a.starts_on, a.accepted_at::date, current_date)
    into agreement_schedule, agreement_start
    from public.service_agreements a
   where a.member_id = p_member_id and a.status = 'accepted'
   order by a.accepted_at desc nulls last, a.created_at desc limit 1;
  if agreement_schedule is null then return; end if;

  for visit_number in 1..4 loop
    insert into public.visits(member_id, property_id, service_year, quarter, title, scheduled_start, scheduled_end, status)
    values (p_member_id, p_property_id, p_service_year, visit_number, visit_titles[visit_number],
      public.care_cycle_visit_at(agreement_start, visit_number, p_service_year),
      public.care_cycle_visit_at(agreement_start, visit_number, p_service_year) + interval '2 hours', 'scheduled')
    on conflict(member_id, service_year, quarter) do update set property_id = excluded.property_id, title = excluded.title
    returning id into visit_id;

    insert into public.visit_services(visit_id, service_name, sort_order)
    select visit_id, entry.key, row_number() over (order by entry.ordinality) - 1
    from jsonb_each(agreement_schedule) with ordinality as entry(key, value, ordinality)
    where entry.key <> '_labels' and jsonb_typeof(entry.value) = 'array' and entry.value @> to_jsonb(visit_number)
    on conflict(visit_id, service_name) do nothing;
  end loop;
end $$;

create or replace function public.care_ensure_quarterly_visits(p_member_id uuid, p_property_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin perform public.care_create_service_year(p_member_id, p_property_id, 1); end $$;

create or replace function public.care_roll_service_year_after_fourth_visit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.quarter = 4 and new.status = 'completed' and old.status is distinct from 'completed'
     and exists (select 1 from public.memberships ms where ms.member_id = new.member_id and ms.status = 'active')
     and exists (select 1 from public.service_agreements a where a.member_id = new.member_id and a.status = 'accepted') then
    perform public.care_create_service_year(new.member_id, new.property_id, new.service_year + 1);
    update public.memberships set current_year = greatest(current_year, new.service_year + 1) where member_id = new.member_id;
  end if;
  return new;
end $$;

drop trigger if exists visits_roll_service_year on public.visits;
create trigger visits_roll_service_year after update of status on public.visits
for each row execute function public.care_roll_service_year_after_fourth_visit();

revoke all on function public.care_cycle_visit_at(date, integer, integer) from public, anon, authenticated;
revoke all on function public.care_create_service_year(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.care_roll_service_year_after_fourth_visit() from public, anon, authenticated;
revoke all on function public.care_ensure_quarterly_visits(uuid, uuid) from public, anon, authenticated;
