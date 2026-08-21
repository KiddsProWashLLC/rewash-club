create or replace function public.care_ensure_quarterly_visits(
  p_member_id uuid,
  p_property_id uuid
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  q integer;
  v_id uuid;
  services jsonb;
  titles jsonb;
  agreement_schedule jsonb;
  org_id uuid;
begin
  select m.organization_id
    into org_id
    from public.members m
   where m.id = p_member_id;

  select a.service_schedule
    into agreement_schedule
    from public.service_agreements a
   where a.member_id = p_member_id
     and a.status = 'accepted'
   order by a.accepted_at desc nulls last, a.created_at desc
   limit 1;

  select t.visit_titles, t.visit_services
    into titles, services
    from public.organization_templates t
   where t.organization_id = org_id;

  titles := coalesce(
    agreement_schedule -> '_labels',
    titles,
    '["Initial Visit","Second Visit","Third Visit","Fourth Visit"]'::jsonb
  );
  services := coalesce(services, '{}'::jsonb);

  for q in 1..4 loop
    insert into public.visits(member_id, property_id, quarter, title, status)
    values (
      p_member_id,
      p_property_id,
      q,
      coalesce(titles ->> (q - 1), 'Visit ' || q),
      'unscheduled'
    )
    on conflict(member_id, quarter) do update
      set property_id = excluded.property_id
    returning id into v_id;

    if agreement_schedule is not null then
      insert into public.visit_services(visit_id, service_name, sort_order)
      select
        v_id,
        entry.key,
        row_number() over (order by entry.ordinality) - 1
      from jsonb_each(agreement_schedule) with ordinality as entry(key, value, ordinality)
      where entry.key <> '_labels'
        and entry.value @> to_jsonb(q)
      on conflict(visit_id, service_name) do nothing;
    else
      insert into public.visit_services(visit_id, service_name, sort_order)
      select v_id, item.value, item.ordinality - 1
      from jsonb_array_elements_text(coalesce(services -> q::text, '[]'::jsonb))
        with ordinality as item(value, ordinality)
      on conflict(visit_id, service_name) do nothing;
    end if;
  end loop;
end
$$;
