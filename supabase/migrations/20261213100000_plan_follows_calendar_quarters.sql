-- Service plans follow the calendar.
--
-- A plan's template has four columns, Q1 to Q4, for the calendar quarters
-- (Jan-Mar, Apr-Jun, Jul-Sep, Oct-Dec). The agreement's start month picks the
-- member's first quarter, and the visits go around the year from there: a
-- member who starts in April gets the Q2 services on visit 1, then Q3, Q4
-- and Q1. Before this, visit 1 always got the Q1 services.
--
-- New visits also get a balanced date: the work day (Mon-Fri) within three
-- days of the due date that has the fewest jobs, preferring days with other
-- jobs in the same ZIP code, with the arrival window after the jobs already
-- booked, and the technician already working that ZIP that day.
--
-- Run once in the Supabase SQL editor. Safe to run again.

alter table public.visits add column if not exists calendar_quarter smallint;
do $$ begin
  alter table public.visits add constraint visits_calendar_quarter_check check (calendar_quarter between 1 and 4);
exception when duplicate_object then null; end $$;

-- Visits made before this change got the services of the column that matches
-- their visit number, so that is their calendar quarter.
update public.visits set calendar_quarter = quarter
 where calendar_quarter is null and quarter between 1 and 4;

-- Calendar quarter (1-4) of a date.
create or replace function public.care_start_quarter(p_start date)
returns integer language sql immutable set search_path = '' as $$
  select ((extract(month from p_start)::integer - 1) / 3) + 1
$$;

-- Calendar quarter whose services go on visit p_visit_number (1-4) of a plan
-- that starts on p_start.
create or replace function public.care_plan_quarter(p_start date, p_visit_number integer)
returns integer language sql immutable set search_path = '' as $$
  select ((public.care_start_quarter(p_start) - 1 + p_visit_number - 1) % 4) + 1
$$;

-- Picks the day, arrival time and technician for a new visit due on p_due.
create or replace function public.care_balanced_visit_slot(p_member_id uuid, p_property_id uuid, p_due date)
returns table(slot_start timestamptz, technician text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_org uuid; v_zip text; v_day date; v_best date; v_best_score numeric; v_score numeric;
  v_count integer; v_near integer; v_best_count integer := 0; v_tech text;
  v_tomorrow date := ((now() at time zone 'America/New_York')::date + 1);
begin
  select organization_id into v_org from public.members where id = p_member_id;
  select nullif(trim(postal_code), '') into v_zip from public.properties where id = p_property_id;

  for v_day in select generate_series(p_due - 3, p_due + 3, interval '1 day')::date loop
    continue when extract(isodow from v_day) in (6, 7) or v_day < v_tomorrow;
    select count(*), count(*) filter (where v_zip is not null and nullif(trim(pr.postal_code), '') = v_zip)
      into v_count, v_near
      from public.visits vi
      join public.members m on m.id = vi.member_id
      left join public.properties pr on pr.id = vi.property_id
     where m.organization_id = v_org
       and vi.status <> 'cancelled'
       and (vi.scheduled_start at time zone 'America/New_York')::date = v_day;
    v_score := v_count * 10 - least(v_near, 3) * 15 + abs(v_day - p_due) * 4 + case when v_count >= 8 then 100 else 0 end;
    if v_best is null or v_score < v_best_score then
      v_best := v_day; v_best_score := v_score; v_best_count := v_count;
    end if;
  end loop;

  -- Due date in the past or no work day left in the window: keep the old rule
  -- (the due date, a weekend moved to Monday, 9 AM).
  if v_best is null then
    v_best := p_due;
    if extract(isodow from v_best) = 6 then v_best := v_best + 2;
    elsif extract(isodow from v_best) = 7 then v_best := v_best + 1; end if;
    v_best_count := 0;
  end if;

  if v_zip is not null then
    select vi.technician_name into v_tech
      from public.visits vi
      join public.members m on m.id = vi.member_id
      join public.properties pr on pr.id = vi.property_id
     where m.organization_id = v_org
       and vi.status <> 'cancelled'
       and nullif(trim(vi.technician_name), '') is not null
       and nullif(trim(pr.postal_code), '') = v_zip
       and (vi.scheduled_start at time zone 'America/New_York')::date = v_best
     group by vi.technician_name
     order by count(*) desc, vi.technician_name
     limit 1;
  end if;

  slot_start := make_timestamptz(extract(year from v_best)::integer, extract(month from v_best)::integer,
    extract(day from v_best)::integer, case when v_best_count < 4 then 9 + 2 * v_best_count else 9 end, 0, 0, 'America/New_York');
  technician := v_tech;
  return next;
end $$;

create or replace function public.care_create_service_year(p_member_id uuid, p_property_id uuid, p_service_year integer)
returns void language plpgsql set search_path = '' as $$
declare
  visit_number integer; v_visit_id uuid; v_inserted boolean; v_quarter integer; v_due date;
  v_slot timestamptz; v_tech text; agreement_schedule jsonb; agreement_start date;
  visit_titles constant text[] := array['Initial Visit','Second Visit','Third Visit','Fourth Visit'];
begin
  select a.service_schedule, coalesce(a.starts_on, a.accepted_at::date, current_date)
    into agreement_schedule, agreement_start
    from public.service_agreements a
   where a.member_id = p_member_id and a.status = 'accepted'
   order by a.accepted_at desc nulls last, a.created_at desc limit 1;
  if agreement_schedule is null then return; end if;

  for visit_number in 1..4 loop
    v_quarter := public.care_plan_quarter(agreement_start, visit_number);
    v_due := (agreement_start + make_interval(months => ((p_service_year - 1) * 12) + ((visit_number - 1) * 3)))::date;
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

revoke all on function public.care_start_quarter(date) from public, anon, authenticated;
revoke all on function public.care_plan_quarter(date, integer) from public, anon, authenticated;
revoke all on function public.care_balanced_visit_slot(uuid, uuid, date) from public, anon, authenticated;
revoke all on function public.care_create_service_year(uuid, uuid, integer) from public, anon, authenticated;
