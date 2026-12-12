-- Member portal: let a member mark their own notifications read or unread.
-- Safe to run more than once.
--
-- The portal's bell list used to set notifications.read_at with a plain
-- update, which the table's row rules can silently block. This function
-- checks that each notification belongs to the signed-in member and updates
-- only those.
--   p_ids  = the notifications to change, or null for all of the member's
--   p_read = true marks read, false marks unread
-- Returns how many notifications changed.

create or replace function public.member_set_notifications_read(
  p_ids uuid[] default null,
  p_read boolean default true
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  changed integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  update public.notifications n
     set read_at = case when p_read then now() else null end
   where n.member_id in (select m.id from public.members m where m.auth_user_id = auth.uid())
     and (p_ids is null or n.id = any(p_ids))
     and (case when p_read then n.read_at is null else n.read_at is not null end);

  get diagnostics changed = row_count;
  return changed;
end;
$$;

revoke all on function public.member_set_notifications_read(uuid[], boolean) from public, anon;
grant execute on function public.member_set_notifications_read(uuid[], boolean) to authenticated;

notify pgrst, 'reload schema';
