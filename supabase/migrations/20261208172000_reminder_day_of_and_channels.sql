-- Visit reminders: add the day-of reminder (0 days) and record the company and
-- the outcome of each channel (text and email) for every reminder.
alter table public.visit_reminder_deliveries drop constraint if exists visit_reminder_deliveries_reminder_days_check;
alter table public.visit_reminder_deliveries add constraint visit_reminder_deliveries_reminder_days_check
  check (reminder_days in (30, 15, 7, 3, 1, 0));
alter table public.visit_reminder_deliveries add column if not exists organization_id uuid
  references public.organizations(id) on delete cascade;
alter table public.visit_reminder_deliveries add column if not exists sms_status text;
alter table public.visit_reminder_deliveries add column if not exists sms_error text;
alter table public.visit_reminder_deliveries add column if not exists email_status text;
update public.visit_reminder_deliveries d set organization_id = m.organization_id
  from public.members m where m.id = d.member_id and d.organization_id is null;
create index if not exists visit_reminder_deliveries_org_idx
  on public.visit_reminder_deliveries(organization_id, created_at desc);
