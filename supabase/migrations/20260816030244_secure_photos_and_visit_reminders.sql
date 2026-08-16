create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create table if not exists public.internal_cron_secrets (
  key text primary key,
  secret text not null,
  created_at timestamptz not null default now()
);
alter table public.internal_cron_secrets enable row level security;
revoke all on public.internal_cron_secrets from anon, authenticated;
grant select on public.internal_cron_secrets to service_role;
insert into public.internal_cron_secrets(key, secret)
values (
  'visit_reminders',
  replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
)
on conflict (key) do nothing;

create table if not exists public.visit_reminder_deliveries (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.visits(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  reminder_days integer not null check (reminder_days in (15, 7, 1)),
  status text not null default 'processing' check (status in ('processing','sent','skipped','failed')),
  notification_id uuid references public.notifications(id) on delete set null,
  email_id text,
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (visit_id, reminder_days)
);
create index if not exists visit_reminder_deliveries_member_id_idx
  on public.visit_reminder_deliveries(member_id);
alter table public.visit_reminder_deliveries enable row level security;
drop policy if exists visit_reminder_deliveries_staff_read on public.visit_reminder_deliveries;
create policy visit_reminder_deliveries_staff_read
  on public.visit_reminder_deliveries for select to authenticated
  using (public.can_manage_member(member_id));

drop policy if exists care_photos_admin_all on storage.objects;
drop policy if exists care_photos_tenant_staff_all on storage.objects;
create policy care_photos_tenant_staff_all
  on storage.objects for all to authenticated
  using (
    bucket_id = 'care-photos'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      then public.can_manage_member(((storage.foldername(name))[1])::uuid)
      else false
    end
  )
  with check (
    bucket_id = 'care-photos'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      then public.can_manage_member(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

revoke execute on function public.get_my_tenant_slug() from anon;
grant execute on function public.get_my_tenant_slug() to authenticated;

select cron.schedule(
  'rewash-visit-reminders',
  '5 13 * * *',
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
