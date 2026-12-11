-- iPhone app push notifications.
--
-- The ReWash Club iPhone app (mobile/) asks staff for permission to send
-- notifications and registers the phone's Apple push token here. The
-- notify-admins edge function then sends each admin alert to those phones as
-- well as by email and text.
--
-- * push_devices: one row per phone (its Apple token), owned by the login
--   that last signed in on it. Rows are written only through the two
--   functions below, so a token can move to whoever signs in on that phone.
-- * admin_notification_preferences.push_enabled: per alert, per person, the
--   "App" column in Settings > Notifications. Empty means the default
--   (on for owners and admins, off for everyone else), like email and text.
--
-- Safe to run more than once.

begin;

create table if not exists public.push_devices (
  token text primary key,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null default 'ios',
  app_version text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_devices_user_idx on public.push_devices (auth_user_id);

alter table public.push_devices enable row level security;

drop policy if exists push_devices_own_read on public.push_devices;
create policy push_devices_own_read on public.push_devices
  for select to authenticated
  using (auth_user_id = (select auth.uid()));

-- Signed in on the app: this phone now gets this login's alerts.
create or replace function public.register_push_device(
  p_token text, p_platform text default 'ios', p_app_version text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_token text := lower(trim(coalesce(p_token, '')));
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.';
  end if;
  if v_token !~ '^[0-9a-f]{32,200}$' then
    raise exception 'That is not a push token.';
  end if;
  insert into public.push_devices (token, auth_user_id, platform, app_version, last_error, updated_at)
  values (v_token, (select auth.uid()), coalesce(nullif(trim(p_platform), ''), 'ios'), left(p_app_version, 40), null, now())
  on conflict (token) do update
    set auth_user_id = excluded.auth_user_id,
        platform = excluded.platform,
        app_version = excluded.app_version,
        last_error = null,
        updated_at = now();
end;
$$;
revoke all on function public.register_push_device(text, text, text) from public, anon;
grant execute on function public.register_push_device(text, text, text) to authenticated;

-- Signed out on the app: stop sending to this phone. Works without a login
-- (the app has already signed out); only the phone itself knows its token.
create or replace function public.forget_push_device(p_token text)
returns void
language sql security definer set search_path = '' as $$
  delete from public.push_devices where token = lower(trim(coalesce(p_token, '')));
$$;
revoke all on function public.forget_push_device(text) from public;
grant execute on function public.forget_push_device(text) to anon, authenticated;

alter table public.admin_notification_preferences
  add column if not exists push_enabled boolean;

-- What happened to the push for each alert, next to email_status/sms_status.
alter table public.admin_notifications
  add column if not exists push_status text;

commit;
