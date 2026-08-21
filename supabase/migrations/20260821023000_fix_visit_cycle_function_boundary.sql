create or replace function public.care_ensure_quarterly_visits(p_member_id uuid, p_property_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is not null
     and not exists (
       select 1 from public.members m
       where m.id = p_member_id and m.auth_user_id = (select auth.uid())
     )
     and not exists (
       select 1
       from public.members m
       join public.organization_users ou on ou.organization_id = m.organization_id
       where m.id = p_member_id and ou.auth_user_id = (select auth.uid())
     ) then
    raise exception 'You do not have access to create these visits.' using errcode = '42501';
  end if;
  perform public.care_create_service_year(p_member_id, p_property_id, 1);
end $$;
revoke all on function public.care_ensure_quarterly_visits(uuid, uuid) from public, anon;
grant execute on function public.care_ensure_quarterly_visits(uuid, uuid) to authenticated;
