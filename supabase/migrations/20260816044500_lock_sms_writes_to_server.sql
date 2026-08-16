-- Keep portal messaging client-writable, but route every SMS send through the audited server provider.
drop policy if exists messages_tenant_staff_all on public.messages;
create policy messages_tenant_staff_all on public.messages for all to authenticated
  using (channel='portal' and public.can_manage_member(member_id))
  with check (channel='portal' and public.can_manage_member(member_id));
drop policy if exists messages_own_insert on public.messages;
create policy messages_own_insert on public.messages for insert to authenticated
  with check (channel='portal' and member_id in (select id from public.members where auth_user_id=(select auth.uid())) and sender_type='member' and sender_auth_user_id=(select auth.uid()));
drop policy if exists messages_own_read on public.messages;
create policy messages_own_read on public.messages for select to authenticated
  using (channel='portal' and member_id in (select id from public.members where auth_user_id=(select auth.uid())));
