-- ReWash Club multi-tenant business messaging foundation.
create table if not exists public.organization_messaging_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  provider text not null default 'twilio' check (provider in ('twilio')),
  status text not null default 'not_configured' check (status in ('not_configured','draft','pending','active','action_required','suspended','error')),
  onboarding_step smallint not null default 1 check (onboarding_step between 1 and 5),
  legal_business_name text,
  business_type text,
  website_url text,
  tax_id_last4 text,
  street_address text,
  city text,
  region text,
  postal_code text,
  contact_name text,
  contact_email text,
  contact_phone text,
  messaging_use_cases text[] not null default '{}',
  consent_methods text[] not null default '{}',
  sample_messages text[] not null default '{}',
  opt_in_description text,
  messaging_service_sid text,
  provider_last_error text,
  inbound_enabled boolean not null default false,
  outbound_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.organization_phone_numbers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null default 'twilio' check (provider in ('twilio')),
  provider_number_sid text unique,
  phone_number text not null unique,
  formatted_number text,
  friendly_name text,
  capabilities jsonb not null default '{"sms":true,"mms":false,"voice":false}'::jsonb,
  is_primary boolean not null default true,
  status text not null default 'pending' check (status in ('pending','active','suspended','pending_release','released','error')),
  provisioned_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists organization_phone_numbers_one_primary
  on public.organization_phone_numbers(organization_id) where is_primary and status <> 'released';

create table if not exists public.messaging_registrations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null default 'twilio' check (provider in ('twilio')),
  provider_customer_profile_sid text,
  provider_brand_sid text,
  provider_campaign_sid text,
  business_status text not null default 'not_started',
  brand_status text not null default 'not_started',
  campaign_status text not null default 'not_started',
  overall_status text not null default 'not_started' check (overall_status in ('not_started','draft','pending','in_review','approved','rejected','action_required','suspended','error')),
  rejection_reason text,
  submitted_at timestamptz,
  approved_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists messaging_registrations_current on public.messaging_registrations(organization_id,provider);

create table if not exists public.customer_communication_preferences (
  member_id uuid primary key references public.members(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  normalized_phone text,
  sms_consent_status text not null default 'unknown' check (sms_consent_status in ('unknown','opted_in','opted_out')),
  consent_source text,
  consent_note text,
  consent_captured_at timestamptz,
  opted_out_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid references public.members(id) on delete set null,
  channel text not null default 'sms' check (channel in ('sms','portal')),
  normalized_phone text,
  contact_name text,
  status text not null default 'open' check (status in ('open','closed','archived')),
  assigned_auth_user_id uuid references auth.users(id) on delete set null,
  last_message_at timestamptz,
  last_message_preview text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (channel <> 'sms' or normalized_phone is not null)
);
create unique index if not exists conversations_org_sms_phone on public.conversations(organization_id,normalized_phone) where channel='sms';
create index if not exists conversations_org_last_message on public.conversations(organization_id,last_message_at desc nulls last);

alter table public.messages alter column member_id drop not null;
alter table public.messages add column if not exists organization_id uuid references public.organizations(id) on delete cascade;
alter table public.messages add column if not exists conversation_id uuid references public.conversations(id) on delete cascade;
alter table public.messages add column if not exists channel text not null default 'portal' check (channel in ('portal','sms'));
alter table public.messages add column if not exists direction text check (direction in ('inbound','outbound','internal'));
alter table public.messages add column if not exists message_type text not null default 'manual' check (message_type in ('manual','automated','system'));
alter table public.messages add column if not exists from_phone text;
alter table public.messages add column if not exists to_phone text;
alter table public.messages add column if not exists provider text;
alter table public.messages add column if not exists provider_message_sid text;
alter table public.messages add column if not exists provider_status text;
alter table public.messages add column if not exists provider_error_code text;
alter table public.messages add column if not exists provider_error_message text;
alter table public.messages add column if not exists is_automated boolean not null default false;
alter table public.messages add column if not exists automation_key text;
alter table public.messages add column if not exists segment_count integer;
alter table public.messages add column if not exists cost numeric(12,5);
alter table public.messages add column if not exists currency text;
alter table public.messages add column if not exists sent_at timestamptz;
alter table public.messages add column if not exists delivered_at timestamptz;
alter table public.messages add column if not exists failed_at timestamptz;
alter table public.messages add column if not exists received_at timestamptz;
alter table public.messages add column if not exists updated_at timestamptz not null default now();
create unique index if not exists messages_provider_sid_unique on public.messages(provider,provider_message_sid) where provider_message_sid is not null;
create index if not exists messages_conversation_created on public.messages(conversation_id,created_at);
create index if not exists messages_org_created on public.messages(organization_id,created_at desc);

update public.messages m set organization_id=me.organization_id, direction=case when m.sender_type='member' then 'inbound' else 'outbound' end
from public.members me where m.member_id=me.id and m.organization_id is null;

create table if not exists public.message_attachments (
  id uuid primary key default gen_random_uuid(), message_id uuid not null references public.messages(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  media_url text not null, content_type text, provider_media_sid text, created_at timestamptz not null default now()
);
create table if not exists public.conversation_read_state (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  last_read_at timestamptz not null default now(), primary key(conversation_id,auth_user_id)
);
create table if not exists public.messaging_team_permissions (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  can_view boolean not null default true, can_send boolean not null default false,
  can_manage boolean not null default false, updated_at timestamptz not null default now(),
  primary key(organization_id,auth_user_id)
);
create table if not exists public.messaging_audit_events (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_auth_user_id uuid references auth.users(id) on delete set null, event_type text not null,
  target_type text, target_id text, metadata jsonb not null default '{}', created_at timestamptz not null default now()
);

create or replace function private.messaging_org_allowed(target uuid, require_manage boolean default false)
returns boolean language sql stable security definer set search_path=public,private as $$
  select exists(select 1 from public.organization_users ou where ou.organization_id=target and ou.auth_user_id=(select auth.uid()) and (not require_manage or ou.role in ('owner','admin')))
  or ((select auth.jwt()->'app_metadata'->>'platform_role')='owner');
$$;

create or replace function public.messaging_touch_conversation() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.conversation_id is not null then
    update public.conversations set last_message_at=coalesce(new.created_at,now()), last_message_preview=left(new.body,160), updated_at=now() where id=new.conversation_id;
  end if;
  return new;
end $$;
drop trigger if exists messages_touch_conversation on public.messages;
create trigger messages_touch_conversation after insert on public.messages for each row execute function public.messaging_touch_conversation();

do $$ declare t text; begin
  foreach t in array array['organization_messaging_settings','organization_phone_numbers','messaging_registrations','customer_communication_preferences','conversations','message_attachments','conversation_read_state','messaging_team_permissions','messaging_audit_events'] loop
    execute format('alter table public.%I enable row level security',t);
  end loop;
end $$;

drop policy if exists messaging_settings_staff on public.organization_messaging_settings;
create policy messaging_settings_staff on public.organization_messaging_settings for select to authenticated using (private.messaging_org_allowed(organization_id));
create policy messaging_settings_manage on public.organization_messaging_settings for all to authenticated using (private.messaging_org_allowed(organization_id,true)) with check (private.messaging_org_allowed(organization_id,true));
create policy messaging_numbers_staff on public.organization_phone_numbers for select to authenticated using (private.messaging_org_allowed(organization_id));
create policy messaging_numbers_manage on public.organization_phone_numbers for all to authenticated using (private.messaging_org_allowed(organization_id,true)) with check (private.messaging_org_allowed(organization_id,true));
create policy messaging_registrations_staff on public.messaging_registrations for select to authenticated using (private.messaging_org_allowed(organization_id));
create policy messaging_registrations_manage on public.messaging_registrations for all to authenticated using (private.messaging_org_allowed(organization_id,true)) with check (private.messaging_org_allowed(organization_id,true));
create policy communication_preferences_staff on public.customer_communication_preferences for all to authenticated using (private.messaging_org_allowed(organization_id)) with check (private.messaging_org_allowed(organization_id));
create policy conversations_staff on public.conversations for all to authenticated using (private.messaging_org_allowed(organization_id)) with check (private.messaging_org_allowed(organization_id));
create policy message_attachments_staff on public.message_attachments for all to authenticated using (private.messaging_org_allowed(organization_id)) with check (private.messaging_org_allowed(organization_id));
create policy conversation_read_state_own on public.conversation_read_state for all to authenticated using (auth_user_id=(select auth.uid()) and private.messaging_org_allowed(organization_id)) with check (auth_user_id=(select auth.uid()) and private.messaging_org_allowed(organization_id));
create policy messaging_permissions_staff on public.messaging_team_permissions for select to authenticated using (private.messaging_org_allowed(organization_id));
create policy messaging_permissions_manage on public.messaging_team_permissions for all to authenticated using (private.messaging_org_allowed(organization_id,true)) with check (private.messaging_org_allowed(organization_id,true));
create policy messaging_audit_staff on public.messaging_audit_events for select to authenticated using (private.messaging_org_allowed(organization_id,true));

-- Existing message policies remain valid for portal messages. Add tenant policies for SMS rows.
create policy messages_sms_staff_select on public.messages for select to authenticated using (channel='sms' and private.messaging_org_allowed(organization_id));
create policy messages_sms_staff_update on public.messages for update to authenticated using (channel='sms' and private.messaging_org_allowed(organization_id)) with check (channel='sms' and private.messaging_org_allowed(organization_id));

grant select,insert,update,delete on public.organization_messaging_settings,public.organization_phone_numbers,public.messaging_registrations,public.customer_communication_preferences,public.conversations,public.message_attachments,public.conversation_read_state,public.messaging_team_permissions to authenticated;
grant select on public.messaging_audit_events to authenticated;
grant execute on function private.messaging_org_allowed(uuid,boolean) to authenticated;

alter publication supabase_realtime add table public.conversations;
alter publication supabase_realtime add table public.conversation_read_state;
-- messages is already part of the publication in the existing application.
