-- One-time fix for members whose plan started outside January-March.
--
-- Before 20261213100000, visit 1 always got the Q1 services. This gives each
-- upcoming visit the services of its calendar quarter instead (an April
-- start: visit 1 Q2, visit 2 Q3, visit 3 Q4, visit 4 Q1).
--
-- It only changes a visit when all of these hold, so staff work is never lost:
--   * the visit is not completed, cancelled, on the way or in progress;
--   * no service on it is checked off;
--   * its checklist is exactly what the plan put there (no added, removed or
--     moved services).
-- Dates and technicians are not changed, and no member is texted or emailed.
-- The last query lists every visit it fixed and every one it left for you to
-- check by hand. Run after 20261213100000. Safe to run again.

create temporary table quarter_fix_report(member_id uuid, visit_id uuid, visit_number integer, service_year integer,
  from_quarter integer, to_quarter integer, result text) on commit preserve rows;

do $$
declare
  r record; v_should integer; v_have text[]; v_old text[]; v_new text[]; v_done boolean;
begin
  for r in
    select vi.id, vi.member_id, vi.quarter, vi.service_year, vi.status, coalesce(vi.calendar_quarter, vi.quarter) as cal,
           a.service_schedule, coalesce(a.starts_on, a.accepted_at::date) as starts_on
      from public.visits vi
      join lateral (
        select sa.service_schedule, sa.starts_on, sa.accepted_at
          from public.service_agreements sa
         where sa.member_id = vi.member_id and sa.status = 'accepted'
         order by sa.accepted_at desc nulls last, sa.created_at desc limit 1
      ) a on true
     where vi.quarter between 1 and 4
       and coalesce(a.starts_on, a.accepted_at::date) is not null
  loop
    v_should := public.care_plan_quarter(r.starts_on, r.quarter);
    continue when v_should = r.cal;

    if r.status in ('completed', 'cancelled', 'on_the_way', 'in_progress') then
      insert into quarter_fix_report values (r.member_id, r.id, r.quarter, r.service_year, r.cal, v_should, 'left alone: visit is ' || r.status);
      continue;
    end if;

    select coalesce(array_agg(service_name order by service_name), '{}'), coalesce(bool_or(completed), false)
      into v_have, v_done from public.visit_services where visit_id = r.id;
    select coalesce(array_agg(e.key order by e.key), '{}') into v_old
      from jsonb_each(r.service_schedule) e
     where e.key <> '_labels' and jsonb_typeof(e.value) = 'array' and e.value @> to_jsonb(r.cal);
    select coalesce(array_agg(e.key order by e.key), '{}') into v_new
      from jsonb_each(r.service_schedule) e
     where e.key <> '_labels' and jsonb_typeof(e.value) = 'array' and e.value @> to_jsonb(v_should);

    if v_done then
      insert into quarter_fix_report values (r.member_id, r.id, r.quarter, r.service_year, r.cal, v_should, 'left alone: a service is already checked off');
    elsif v_have <> v_old and cardinality(v_have) > 0 then
      insert into quarter_fix_report values (r.member_id, r.id, r.quarter, r.service_year, r.cal, v_should, 'left alone: checklist was changed by staff');
    else
      delete from public.visit_services where visit_id = r.id;
      insert into public.visit_services(visit_id, service_name, sort_order)
      select r.id, e.key, row_number() over (order by e.ordinality) - 1
        from jsonb_each(r.service_schedule) with ordinality as e(key, value, ordinality)
       where e.key <> '_labels' and jsonb_typeof(e.value) = 'array' and e.value @> to_jsonb(v_should);
      update public.visits set calendar_quarter = v_should, updated_at = now() where id = r.id;
      insert into quarter_fix_report values (r.member_id, r.id, r.quarter, r.service_year, r.cal, v_should, 'fixed');
    end if;
  end loop;
end $$;

select coalesce(trim(m.first_name || ' ' || m.last_name), 'Member') as member, q.service_year as plan_year,
       q.visit_number, 'Q' || q.from_quarter || ' -> Q' || q.to_quarter as quarter_change, q.result
  from quarter_fix_report q join public.members m on m.id = q.member_id
 order by q.result <> 'fixed', member, q.service_year, q.visit_number;
