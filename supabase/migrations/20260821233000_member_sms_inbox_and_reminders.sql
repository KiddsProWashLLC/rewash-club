drop policy if exists messages_own_read on public.messages;
create policy messages_own_read on public.messages for select to authenticated
  using (member_id in (select id from public.members where auth_user_id=(select auth.uid())));

alter table public.visit_reminder_deliveries drop constraint if exists visit_reminder_deliveries_reminder_days_check;
alter table public.visit_reminder_deliveries add constraint visit_reminder_deliveries_reminder_days_check
  check (reminder_days in (30,15,7,3,1));
