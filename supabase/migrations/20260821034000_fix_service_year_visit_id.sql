create or replace function public.care_create_service_year(p_member_id uuid,p_property_id uuid,p_service_year integer)
returns void language plpgsql set search_path='' as $$
declare
  visit_number integer; v_visit_id uuid; agreement_schedule jsonb; agreement_start date;
  visit_titles constant text[] := array['Initial Visit','Second Visit','Third Visit','Fourth Visit'];
begin
  select a.service_schedule,coalesce(a.starts_on,a.accepted_at::date,current_date)
    into agreement_schedule,agreement_start from public.service_agreements a
   where a.member_id=p_member_id and a.status='accepted'
   order by a.accepted_at desc nulls last,a.created_at desc limit 1;
  if agreement_schedule is null then return; end if;
  for visit_number in 1..4 loop
    insert into public.visits(member_id,property_id,service_year,quarter,title,scheduled_start,scheduled_end,status)
    values(p_member_id,p_property_id,p_service_year,visit_number,visit_titles[visit_number],
      public.care_cycle_visit_at(agreement_start,visit_number,p_service_year),
      public.care_cycle_visit_at(agreement_start,visit_number,p_service_year)+interval '2 hours','scheduled')
    on conflict(member_id,service_year,quarter) do update set property_id=excluded.property_id,title=excluded.title
    returning id into v_visit_id;
    insert into public.visit_services(visit_id,service_name,sort_order)
    select v_visit_id,entry.key,row_number() over(order by entry.ordinality)-1
      from jsonb_each(agreement_schedule) with ordinality as entry(key,value,ordinality)
     where entry.key<>'_labels' and jsonb_typeof(entry.value)='array' and entry.value @> to_jsonb(visit_number)
    on conflict(visit_id,service_name) do nothing;
  end loop;
end $$;
