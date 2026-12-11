-- Campaigns add-on: text blasts and email campaigns to a company's own
-- customers, with marketing consent kept separate from service-text consent.
--
--   * organization_marketing_settings: the add-on switch, time zone, sending
--     window (8 AM to 9 PM) and the business address for email footers.
--   * customer_communication_preferences gains marketing text and marketing
--     email consent (opt-out by default) and an email unsubscribe token.
--     Service texts keep using sms_consent_status, unchanged.
--   * messaging_registrations gains what tells the app whether marketing
--     texts are approved: either the company's one registration covers
--     marketing ("mixed", every new registration from now on) or a second,
--     marketing-only campaign on its own number was approved (companies that
--     registered before this).
--   * organization_phone_numbers gains purpose (main / marketing).
--   * marketing_campaigns and marketing_campaign_recipients: each campaign
--     and every person it went to (or why they were skipped).
--   * care_member_set_marketing: a member turns deals on or off in the portal.
--   * A job every minute sends what is queued, a few at a time.
--
-- Only the edge functions (service role) send or change campaigns. Company
-- staff can read their own company's campaigns. Safe to run more than once.

begin;

-- 1. Settings and the add-on switch ---------------------------------------------

create table if not exists public.organization_marketing_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  enabled boolean not null default false,
  time_zone text not null default 'America/New_York',
  quiet_start smallint not null default 8 check (quiet_start between 0 and 23),
  quiet_end smallint not null default 21 check (quiet_end between 1 and 24),
  texts_per_minute smallint not null default 20 check (texts_per_minute between 1 and 60),
  business_address text,
  enabled_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.organization_marketing_settings enable row level security;
drop policy if exists marketing_settings_staff_read on public.organization_marketing_settings;
create policy marketing_settings_staff_read on public.organization_marketing_settings
  for select to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());
drop policy if exists marketing_settings_admin_write on public.organization_marketing_settings;
create policy marketing_settings_admin_write on public.organization_marketing_settings
  for all to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin']) or private.is_platform_owner())
  with check (private.has_organization_role(organization_id, array['owner','admin']) or private.is_platform_owner());
grant select, insert, update on public.organization_marketing_settings to authenticated;

-- 2. Marketing consent ------------------------------------------------------------

alter table public.customer_communication_preferences
  add column if not exists marketing_sms_status text not null default 'not_asked',
  add column if not exists marketing_sms_source text,
  add column if not exists marketing_sms_note text,
  add column if not exists marketing_sms_at timestamptz,
  add column if not exists marketing_sms_requested_at timestamptz,
  add column if not exists marketing_email_status text not null default 'not_subscribed',
  add column if not exists marketing_email_source text,
  add column if not exists marketing_email_at timestamptz,
  add column if not exists email_unsubscribe_token uuid not null default gen_random_uuid();
do $$ begin
  alter table public.customer_communication_preferences
    add constraint ccp_marketing_sms_status_check
    check (marketing_sms_status in ('not_asked','pending','opted_in','opted_out'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.customer_communication_preferences
    add constraint ccp_marketing_email_status_check
    check (marketing_email_status in ('not_subscribed','subscribed','unsubscribed'));
exception when duplicate_object then null; end $$;
create unique index if not exists ccp_email_unsubscribe_token on public.customer_communication_preferences(email_unsubscribe_token);
-- Anyone who already replied STOP is opted out of marketing too.
update public.customer_communication_preferences
  set marketing_sms_status = 'opted_out', marketing_sms_source = 'sms_keyword', marketing_sms_at = coalesce(opted_out_at, now())
  where sms_consent_status = 'opted_out' and marketing_sms_status <> 'opted_out';

-- 3. Registration: does it cover marketing? ---------------------------------------

alter table public.messaging_registrations
  add column if not exists marketing_included boolean not null default false,
  add column if not exists marketing_messaging_service_sid text,
  add column if not exists marketing_campaign_sid text,
  add column if not exists marketing_campaign_status text not null default 'not_started',
  add column if not exists marketing_phone_number text,
  add column if not exists marketing_submitted_at timestamptz,
  add column if not exists marketing_approved_at timestamptz,
  add column if not exists marketing_rejection_reason text;

alter table public.organization_phone_numbers
  add column if not exists purpose text not null default 'main';
do $$ begin
  alter table public.organization_phone_numbers
    add constraint organization_phone_numbers_purpose_check check (purpose in ('main','marketing'));
exception when duplicate_object then null; end $$;

-- 4. Campaigns ----------------------------------------------------------------------

create table if not exists public.marketing_campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  -- blast: a text or email campaign. opt_in_request: the one-time "Reply Y for deals" text.
  kind text not null default 'blast' check (kind in ('blast','opt_in_request')),
  name text not null,
  channel text not null check (channel in ('sms','email')),
  -- everyone | members (on a plan) | customers (no plan)
  audience text not null default 'everyone' check (audience in ('everyone','members','customers')),
  sms_body text,
  email_subject text,
  email_body text,
  status text not null default 'draft'
    check (status in ('draft','scheduled','sending','sent','canceled','failed')),
  scheduled_at timestamptz,
  repeat text not null default 'none' check (repeat in ('none','monthly','yearly')),
  started_at timestamptz,
  finished_at timestamptz,
  recipient_count integer not null default 0,
  sent_count integer not null default 0,
  failed_count integer not null default 0,
  skipped_count integer not null default 0,
  estimated_cost numeric(10,2),
  last_error text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists marketing_campaigns_org on public.marketing_campaigns(organization_id, created_at desc);
create index if not exists marketing_campaigns_due on public.marketing_campaigns(status, scheduled_at) where status in ('scheduled','sending');

create table if not exists public.marketing_campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.marketing_campaigns(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid references public.members(id) on delete set null,
  destination text,
  status text not null default 'queued' check (status in ('queued','sending','sent','failed','skipped')),
  skip_reason text,
  provider_message_id text,
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (campaign_id, member_id)
);
create index if not exists marketing_recipients_queue on public.marketing_campaign_recipients(campaign_id, status);

alter table public.marketing_campaigns enable row level security;
alter table public.marketing_campaign_recipients enable row level security;
drop policy if exists marketing_campaigns_staff_read on public.marketing_campaigns;
create policy marketing_campaigns_staff_read on public.marketing_campaigns
  for select to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());
drop policy if exists marketing_recipients_staff_read on public.marketing_campaign_recipients;
create policy marketing_recipients_staff_read on public.marketing_campaign_recipients
  for select to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());
grant select on public.marketing_campaigns, public.marketing_campaign_recipients to authenticated;

-- 5. Members turn deals on or off in their portal ------------------------------------

create or replace function public.care_member_set_marketing(p_sms boolean, p_email boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  m record;
  pref record;
  now_ts timestamptz := now();
begin
  select id, organization_id, phone into m from public.members where auth_user_id = auth.uid() limit 1;
  if m.id is null then raise exception 'Member not found.'; end if;
  insert into public.customer_communication_preferences(member_id, organization_id, updated_at)
    values (m.id, m.organization_id, now_ts)
    on conflict (member_id) do nothing;
  select * into pref from public.customer_communication_preferences where member_id = m.id;
  if p_sms is not null then
    if p_sms and pref.sms_consent_status = 'opted_out' then
      raise exception 'You replied STOP to our texts. Text START to our number first, then turn this on.';
    end if;
    update public.customer_communication_preferences set
      marketing_sms_status = case when p_sms then 'opted_in' else 'opted_out' end,
      marketing_sms_source = 'member_portal',
      marketing_sms_note = case when p_sms then 'Turned on "deals by text" in the customer portal.' else 'Turned off "deals by text" in the customer portal.' end,
      marketing_sms_at = now_ts, updated_at = now_ts
    where member_id = m.id;
  end if;
  if p_email is not null then
    update public.customer_communication_preferences set
      marketing_email_status = case when p_email then 'subscribed' else 'unsubscribed' end,
      marketing_email_source = 'member_portal', marketing_email_at = now_ts, updated_at = now_ts
    where member_id = m.id;
  end if;
  select * into pref from public.customer_communication_preferences where member_id = m.id;
  return jsonb_build_object('marketing_sms_status', pref.marketing_sms_status, 'marketing_email_status', pref.marketing_email_status);
end $$;
revoke all on function public.care_member_set_marketing(boolean, boolean) from public, anon;
grant execute on function public.care_member_set_marketing(boolean, boolean) to authenticated;

-- 6. Sending job secret ----------------------------------------------------------------

insert into public.internal_cron_secrets(key, secret)
values ('marketing_campaigns',
  replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

commit;

-- pg_cron jobs run outside the transaction above. Every minute the job sends
-- the next few queued texts and emails (it does nothing when nothing is due).
select cron.unschedule('rewash-marketing-campaigns')
  where exists (select 1 from cron.job where jobname = 'rewash-marketing-campaigns');
select cron.schedule(
  'rewash-marketing-campaigns',
  '* * * * *',
  $cron$
    select net.http_post(
      url := 'https://fnanozxzisjryotyntwl.supabase.co/functions/v1/marketing-campaigns',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-rewash-cron-secret', (select secret from public.internal_cron_secrets where key = 'marketing_campaigns')
      ),
      body := '{"action":"tick"}'::jsonb,
      timeout_milliseconds := 60000
    )
    where exists (select 1 from public.marketing_campaigns where status in ('scheduled','sending'));
  $cron$
);
