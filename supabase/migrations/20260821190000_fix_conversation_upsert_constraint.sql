drop index if exists public.conversations_org_sms_phone;

create unique index if not exists conversations_org_channel_phone
  on public.conversations(organization_id, channel, normalized_phone);
