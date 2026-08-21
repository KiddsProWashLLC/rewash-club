drop index if exists public.conversations_org_sms_phone;

create unique index if not exists conversations_org_channel_phone
  on public.conversations(organization_id, channel, normalized_phone);

-- Keep the two-column key while older deployed clients roll forward.
create unique index if not exists conversations_org_phone
  on public.conversations(organization_id, normalized_phone);
