create or replace function public.care_guard_member_update()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  is_admin boolean := coalesce((select auth.jwt()->'app_metadata'->>'role') = 'admin', false);
  is_service boolean := current_user = 'service_role';
  has_accepted boolean := false;
begin
  if is_admin or is_service then
    return new;
  end if;

  if old.auth_user_id is null and new.auth_user_id = (select auth.uid()) then
    new.auth_user_id := (select auth.uid());
    new.status := old.status;
  else
    new.auth_user_id := old.auth_user_id;
    select exists(
      select 1
      from public.service_agreements a
      where a.member_id = old.id and a.status = 'accepted'
    ) into has_accepted;
    if not (new.status = 'active' and old.auth_user_id = (select auth.uid()) and has_accepted) then
      new.status := old.status;
    end if;
  end if;

  new.email := old.email;
  new.member_number := old.member_number;
  new.joined_at := old.joined_at;
  new.created_at := old.created_at;
  return new;
end
$function$;
