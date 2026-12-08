-- Lets each company choose which texts and emails its customers get, and
-- when visit reminders go out. Event keys match
-- supabase/functions/_shared/customer-notifications.mjs.
create table if not exists public.organization_customer_notification_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  -- { "<event>": { "sms": bool, "email": bool } }; a missing event means both on.
  event_channels jsonb not null default '{}'::jsonb,
  reminder_days integer[] not null default '{30,15,7,3,1,0}',
  reminder_sms boolean not null default true,
  reminder_email boolean not null default true,
  -- Hour of the day (Eastern time) reminders are sent.
  reminder_hour integer not null default 8 check (reminder_hour between 5 and 20),
  updated_at timestamptz not null default now(),
  constraint customer_notification_reminder_days_range
    check (reminder_days <@ array[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60])
);

alter table public.organization_customer_notification_settings enable row level security;

drop policy if exists customer_notification_settings_staff_read on public.organization_customer_notification_settings;
create policy customer_notification_settings_staff_read on public.organization_customer_notification_settings
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );

drop policy if exists customer_notification_settings_admin_write on public.organization_customer_notification_settings;
create policy customer_notification_settings_admin_write on public.organization_customer_notification_settings
  for all to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  );

grant select, insert, update on public.organization_customer_notification_settings to authenticated;

-- Reminders may now be sent on any day from 0 to 60 before a visit.
alter table public.visit_reminder_deliveries drop constraint if exists visit_reminder_deliveries_reminder_days_check;
alter table public.visit_reminder_deliveries add constraint visit_reminder_deliveries_reminder_days_check
  check (reminder_days between 0 and 60);

-- Run the reminder job every hour; it sends each company's reminders at the
-- hour that company chose (default 8 AM Eastern).
select cron.schedule(
  'rewash-visit-reminders',
  '5 * * * *',
  $cron$
    select net.http_post(
      url := 'https://fnanozxzisjryotyntwl.supabase.co/functions/v1/send-visit-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-rewash-cron-secret', (select secret from public.internal_cron_secrets where key = 'visit_reminders')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000
    );
  $cron$
);
