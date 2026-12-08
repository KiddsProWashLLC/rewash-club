-- Admin notifications: an in-app bell plus email and text alerts to company
-- staff when something needs attention.
--
-- How it works:
--   * Database triggers on the existing tables add a row to
--     admin_notifications when an event happens (agreement viewed / accepted /
--     declined, member portal message, inbound text, touch-up request,
--     referral, plan-change answer, failed reminder).
--   * A daily job adds rows for things that need a nudge (agreement unsigned
--     3+ days, agreement link expired, visit overdue).
--   * Each new row calls the notify-admins edge function, which emails and/or
--     texts each staff member according to their preferences.
--   * Triggers never block the original action: any error is only logged.
--
-- Safe to run more than once.

begin;

-- 1. Tables ------------------------------------------------------------------

create table if not exists public.admin_notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  event_type text not null,
  title text not null,
  body text,
  section text,
  member_id uuid references public.members(id) on delete set null,
  dedupe_key text unique,
  email_status text,
  sms_status text,
  delivery_error text,
  delivered_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists admin_notifications_org_created_idx
  on public.admin_notifications (organization_id, created_at desc);

create table if not exists public.admin_notification_reads (
  notification_id uuid not null references public.admin_notifications(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, auth_user_id)
);

-- Where to reach each staff member. Email falls back to their login email.
create table if not exists public.admin_notification_contacts (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  email text,
  phone text,
  updated_at timestamptz not null default now(),
  primary key (organization_id, auth_user_id)
);

-- Per staff member, per event. No row = default (owners and admins get
-- email and text for everything, staff get nothing until they opt in).
create table if not exists public.admin_notification_preferences (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null,
  email_enabled boolean not null default true,
  sms_enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (organization_id, auth_user_id, event_type)
);

alter table public.admin_notifications enable row level security;
alter table public.admin_notification_reads enable row level security;
alter table public.admin_notification_contacts enable row level security;
alter table public.admin_notification_preferences enable row level security;

-- 2. Access rules ------------------------------------------------------------

create or replace function private.is_platform_owner()
returns boolean language sql stable as $$
  select coalesce((select auth.jwt() -> 'app_metadata' ->> 'platform_role') = 'owner', false);
$$;
grant execute on function private.is_platform_owner() to authenticated;

drop policy if exists admin_notifications_staff_read on public.admin_notifications;
create policy admin_notifications_staff_read on public.admin_notifications
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );

drop policy if exists admin_notification_reads_own on public.admin_notification_reads;
create policy admin_notification_reads_own on public.admin_notification_reads
  for all to authenticated
  using (auth_user_id = (select auth.uid()))
  with check (auth_user_id = (select auth.uid()));

drop policy if exists admin_notification_contacts_access on public.admin_notification_contacts;
create policy admin_notification_contacts_access on public.admin_notification_contacts
  for all to authenticated
  using (
    (auth_user_id = (select auth.uid()) and private.has_organization_role(organization_id, array['owner','admin','staff']))
    or private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  )
  with check (
    (auth_user_id = (select auth.uid()) and private.has_organization_role(organization_id, array['owner','admin','staff']))
    or private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  );

drop policy if exists admin_notification_preferences_access on public.admin_notification_preferences;
create policy admin_notification_preferences_access on public.admin_notification_preferences
  for all to authenticated
  using (
    (auth_user_id = (select auth.uid()) and private.has_organization_role(organization_id, array['owner','admin','staff']))
    or private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  )
  with check (
    (auth_user_id = (select auth.uid()) and private.has_organization_role(organization_id, array['owner','admin','staff']))
    or private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  );

grant select on public.admin_notifications to authenticated;
grant select, insert, update, delete on public.admin_notification_reads to authenticated;
grant select, insert, update, delete on public.admin_notification_contacts to authenticated;
grant select, insert, update, delete on public.admin_notification_preferences to authenticated;

-- The team list for the settings page: company users with their login email.
-- Owners/admins see everyone; staff see only themselves.
create or replace function public.care_admin_notification_team(p_organization_id uuid)
returns table (auth_user_id uuid, role text, login_email text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select ou.auth_user_id, ou.role::text, u.email::text
  from public.organization_users ou
  join auth.users u on u.id = ou.auth_user_id
  where ou.organization_id = p_organization_id
    and (
      private.has_organization_role(p_organization_id, array['owner','admin'])
      or private.is_platform_owner()
      or ou.auth_user_id = (select auth.uid())
    )
  order by case ou.role when 'owner' then 0 when 'admin' then 1 else 2 end, u.email;
$$;
revoke all on function public.care_admin_notification_team(uuid) from public, anon;
grant execute on function public.care_admin_notification_team(uuid) to authenticated;

-- 3. Creating notifications -------------------------------------------------

create or replace function private.care_admin_notify(
  p_organization_id uuid, p_event text, p_title text, p_body text,
  p_section text, p_member_id uuid default null, p_dedupe text default null
) returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if p_organization_id is null then return; end if;
  insert into public.admin_notifications
    (organization_id, event_type, title, body, section, member_id, dedupe_key)
  values (p_organization_id, p_event, p_title, left(p_body, 500), p_section, p_member_id, p_dedupe)
  on conflict (dedupe_key) do nothing;
exception when others then
  raise warning 'admin notification not created (%): %', p_event, sqlerrm;
end $$;

create or replace function private.care_member_label(p_member_id uuid)
returns table (organization_id uuid, full_name text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select m.organization_id, trim(coalesce(m.first_name, '') || ' ' || coalesce(m.last_name, ''))
  from public.members m where m.id = p_member_id;
$$;

-- Agreements: viewed, accepted, declined.
create or replace function private.care_notify_agreement_status()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare v record;
begin
  if new.status is distinct from old.status and new.status in ('viewed','accepted','declined') then
    select * into v from private.care_member_label(new.member_id);
    perform private.care_admin_notify(
      v.organization_id,
      'agreement_' || new.status,
      coalesce(nullif(v.full_name, ''), 'A member') || case new.status
        when 'viewed' then ' opened their agreement'
        when 'accepted' then ' accepted their agreement'
        else ' declined their agreement' end,
      null, 'Agreements', new.member_id,
      'agreement_' || new.status || ':' || new.id);
  end if;
  return new;
exception when others then
  raise warning 'agreement notification skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_notify_agreement_status on public.service_agreements;
create trigger care_notify_agreement_status
  after update of status on public.service_agreements
  for each row execute function private.care_notify_agreement_status();

-- Messages: member portal messages and inbound texts.
create or replace function private.care_notify_message()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare v record;
begin
  if new.channel = 'portal' and new.sender_type = 'member' then
    select * into v from private.care_member_label(new.member_id);
    perform private.care_admin_notify(
      coalesce(new.organization_id, v.organization_id), 'member_message',
      'New portal message from ' || coalesce(nullif(v.full_name, ''), 'a member'),
      new.body, 'Operations', new.member_id, null);
  elsif new.channel = 'sms' and new.direction = 'inbound' then
    select * into v from private.care_member_label(new.member_id);
    perform private.care_admin_notify(
      new.organization_id, 'sms_received',
      'New text from ' || coalesce(nullif(v.full_name, ''), new.from_phone, 'a customer'),
      new.body, 'Inbox', new.member_id, null);
  end if;
  return new;
exception when others then
  raise warning 'message notification skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_notify_message on public.messages;
create trigger care_notify_message
  after insert on public.messages
  for each row execute function private.care_notify_message();

-- Touch-up requests.
create or replace function private.care_notify_touchup()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare v record;
begin
  select * into v from private.care_member_label(new.member_id);
  perform private.care_admin_notify(
    v.organization_id, 'touchup_requested',
    coalesce(nullif(v.full_name, ''), 'A member') || ' requested a touch-up',
    concat_ws(': ', to_jsonb(new) ->> 'issue_type', to_jsonb(new) ->> 'description'),
    'Operations', new.member_id, 'touchup:' || new.id);
  return new;
exception when others then
  raise warning 'touch-up notification skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_notify_touchup on public.touchup_requests;
create trigger care_notify_touchup
  after insert on public.touchup_requests
  for each row execute function private.care_notify_touchup();

-- Referrals that come in from the public referral page (not staff-entered).
create or replace function private.care_notify_referral()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare v record;
begin
  if coalesce(to_jsonb(new) ->> 'source', 'admin') <> 'admin' then
    select * into v from private.care_member_label(new.member_id);
    perform private.care_admin_notify(
      v.organization_id, 'referral_submitted',
      'New referral from ' || coalesce(nullif(v.full_name, ''), 'a member'),
      concat_ws(' · ', to_jsonb(new) ->> 'referred_name', to_jsonb(new) ->> 'referred_email', to_jsonb(new) ->> 'referred_phone'),
      'Operations', new.member_id, 'referral:' || new.id);
  end if;
  return new;
exception when others then
  raise warning 'referral notification skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_notify_referral on public.referrals;
create trigger care_notify_referral
  after insert on public.referrals
  for each row execute function private.care_notify_referral();

-- Members answering a proposed plan change.
create or replace function private.care_notify_plan_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare v record;
begin
  if new.status is distinct from old.status and new.status in ('accepted','declined') then
    select * into v from private.care_member_label(new.member_id);
    perform private.care_admin_notify(
      v.organization_id, 'plan_change_response',
      coalesce(nullif(v.full_name, ''), 'A member') || ' ' || new.status || ' a plan change',
      to_jsonb(new) ->> 'service_name', 'Members', new.member_id,
      'plan_change:' || new.id || ':' || new.status);
  end if;
  return new;
exception when others then
  raise warning 'plan change notification skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_notify_plan_change on public.service_change_requests;
create trigger care_notify_plan_change
  after update of status on public.service_change_requests
  for each row execute function private.care_notify_plan_change();

-- Visit reminders that failed to send (email or text).
create or replace function private.care_notify_reminder_failed()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare v record;
begin
  if (new.status = 'failed' and old.status is distinct from 'failed')
     or ((to_jsonb(new) ->> 'sms_status') = 'failed' and (to_jsonb(old) ->> 'sms_status') is distinct from 'failed') then
    select * into v from private.care_member_label(new.member_id);
    perform private.care_admin_notify(
      v.organization_id, 'reminder_failed',
      'Visit reminder failed for ' || coalesce(nullif(v.full_name, ''), 'a member'),
      coalesce(new.error, to_jsonb(new) ->> 'sms_error'), 'Schedule', new.member_id,
      'reminder_failed:' || new.id);
  end if;
  return new;
exception when others then
  raise warning 'reminder notification skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_notify_reminder_failed on public.visit_reminder_deliveries;
create trigger care_notify_reminder_failed
  after update on public.visit_reminder_deliveries
  for each row execute function private.care_notify_reminder_failed();

-- 4. Daily checks (9 AM Eastern) ---------------------------------------------

create or replace function private.care_admin_daily_checks()
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare r record;
begin
  -- Agreements sent 3+ days ago and still not signed.
  for r in
    select a.id, a.member_id, m.organization_id,
           trim(coalesce(m.first_name,'') || ' ' || coalesce(m.last_name,'')) as name
    from public.service_agreements a join public.members m on m.id = a.member_id
    where a.status in ('sent','viewed')
      and coalesce(a.sent_at, a.created_at) < now() - interval '3 days'
      and (a.public_token_expires_at is null or a.public_token_expires_at > now())
  loop
    perform private.care_admin_notify(r.organization_id, 'agreement_unsigned',
      coalesce(nullif(r.name,''), 'A member') || ' hasn''t signed their agreement yet',
      'Sent more than 3 days ago. Consider a follow-up call or resend.',
      'Agreements', r.member_id, 'agreement_unsigned:' || r.id);
  end loop;

  -- Agreement links that expired before signing.
  for r in
    select a.id, a.member_id, m.organization_id,
           trim(coalesce(m.first_name,'') || ' ' || coalesce(m.last_name,'')) as name
    from public.service_agreements a join public.members m on m.id = a.member_id
    where a.status in ('sent','viewed')
      and a.public_token_expires_at is not null
      and a.public_token_expires_at <= now()
      and a.public_token_expires_at > now() - interval '30 days'
  loop
    perform private.care_admin_notify(r.organization_id, 'agreement_expired',
      coalesce(nullif(r.name,''), 'A member') || '''s agreement link expired',
      'Resend the agreement to give them a new link.',
      'Agreements', r.member_id, 'agreement_expired:' || r.id);
  end loop;

  -- Visits whose time passed (last 14 days) without being started or completed.
  for r in
    select v.id, v.member_id, m.organization_id, v.title, v.scheduled_start,
           trim(coalesce(m.first_name,'') || ' ' || coalesce(m.last_name,'')) as name
    from public.visits v join public.members m on m.id = v.member_id
    where v.status in ('scheduled','confirmed')
      and v.scheduled_start < now() - interval '1 day'
      and v.scheduled_start > now() - interval '14 days'
  loop
    perform private.care_admin_notify(r.organization_id, 'visit_overdue',
      'Visit overdue for ' || coalesce(nullif(r.name,''), 'a member'),
      coalesce(r.title, 'Visit') || ' was scheduled for ' ||
        to_char(r.scheduled_start at time zone 'America/New_York', 'Mon DD') ||
        ' and is not marked done.',
      'Schedule', r.member_id, 'visit_overdue:' || r.id);
  end loop;
end $$;

-- 5. Delivery: each new notification calls the notify-admins function --------

insert into public.internal_cron_secrets(key, secret)
values ('admin_notifications',
  replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

create or replace function private.care_deliver_admin_notification()
returns trigger language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
begin
  perform net.http_post(
    url := 'https://fnanozxzisjryotyntwl.supabase.co/functions/v1/notify-admins',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-rewash-cron-secret', (select secret from public.internal_cron_secrets where key = 'admin_notifications')
    ),
    body := jsonb_build_object('notification_id', new.id),
    timeout_milliseconds := 30000
  );
  return new;
exception when others then
  raise warning 'admin notification delivery not queued: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_deliver_admin_notification on public.admin_notifications;
create trigger care_deliver_admin_notification
  after insert on public.admin_notifications
  for each row execute function private.care_deliver_admin_notification();

-- Realtime so the bell updates live.
do $$ begin
  alter publication supabase_realtime add table public.admin_notifications;
exception when others then null;
end $$;

commit;

-- pg_cron jobs run outside the transaction above.
select cron.schedule(
  'rewash-admin-daily-checks',
  '0 14 * * *',
  $cron$ select private.care_admin_daily_checks(); $cron$
);
