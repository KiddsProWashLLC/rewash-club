-- Automatic follow-ups for estimates nobody answered and invoices past due.
--
--   * organization_followup_settings: per company, on/off for estimates and
--     for invoices, which days to follow up, email/text/both, the hour to
--     send and the time zone. Off until the company turns it on.
--   * estimates / invoices gain followups_paused (staff can stop follow-ups
--     on one), followup_count and last_followup_at, and reminder_token_hash:
--     the link in the latest follow-up. The link from the first send keeps
--     working.
--   * sales_followups: one row per follow-up sent (what went out, how).
--   * A job every 15 minutes calls the sales-followups function, which sends
--     what is due (it does nothing when every company has follow-ups off).
--
-- Texts follow the same consent rules as every other service text: only to
-- customers who agreed to texts, never after STOP.
--
-- Safe to run more than once.

begin;

-- 1. Settings ---------------------------------------------------------------------

create table if not exists public.organization_followup_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  estimates_enabled boolean not null default false,
  estimate_days integer[] not null default '{3,7}',
  estimate_channel text not null default 'both' check (estimate_channel in ('both','email','text')),
  invoices_enabled boolean not null default false,
  invoice_days integer[] not null default '{1,7,14}',
  invoice_channel text not null default 'both' check (invoice_channel in ('both','email','text')),
  send_hour integer not null default 10 check (send_hour between 6 and 19),
  time_zone text not null default 'America/New_York',
  updated_at timestamptz not null default now()
);
alter table public.organization_followup_settings enable row level security;
drop policy if exists organization_followup_settings_staff on public.organization_followup_settings;
create policy organization_followup_settings_staff on public.organization_followup_settings
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
drop policy if exists organization_followup_settings_admin_write on public.organization_followup_settings;
create policy organization_followup_settings_admin_write on public.organization_followup_settings
  for all to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  );
revoke all on public.organization_followup_settings from anon;
grant select, insert, update on public.organization_followup_settings to authenticated;

-- 2. Per estimate / invoice -----------------------------------------------------------

alter table public.estimates add column if not exists followups_paused boolean not null default false;
alter table public.estimates add column if not exists followup_count integer not null default 0;
alter table public.estimates add column if not exists last_followup_at timestamptz;
alter table public.estimates add column if not exists reminder_token_hash text;
create unique index if not exists estimates_reminder_token_hash_key
  on public.estimates (reminder_token_hash) where reminder_token_hash is not null;

alter table public.invoices add column if not exists followups_paused boolean not null default false;
alter table public.invoices add column if not exists followup_count integer not null default 0;
alter table public.invoices add column if not exists last_followup_at timestamptz;
alter table public.invoices add column if not exists reminder_token_hash text;
create unique index if not exists invoices_reminder_token_hash_key
  on public.invoices (reminder_token_hash) where reminder_token_hash is not null;

-- 3. What went out ----------------------------------------------------------------------

create table if not exists public.sales_followups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('estimate','invoice')),
  record_id uuid not null,
  member_id uuid references public.members(id) on delete set null,
  step integer not null,
  channel text not null,
  -- sent | failed | skipped:<reason> | not_used
  email_status text,
  sms_status text,
  created_at timestamptz not null default now(),
  unique (kind, record_id, step)
);
create index if not exists sales_followups_record_idx on public.sales_followups (record_id, created_at);
create index if not exists sales_followups_org_idx on public.sales_followups (organization_id, created_at desc);
alter table public.sales_followups enable row level security;
drop policy if exists sales_followups_staff on public.sales_followups;
create policy sales_followups_staff on public.sales_followups
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
revoke all on public.sales_followups from anon;
grant select on public.sales_followups to authenticated;

-- 4. Only the edge functions write links and follow-up counts --------------------------

create or replace function private.care_sales_protect()
returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  -- The edge functions (service role) and SQL run by the owner may change anything.
  if (select auth.role()) = 'service_role' or current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  if tg_table_name = 'estimates' then
    new.public_token_hash := old.public_token_hash;
    new.public_token_expires_at := old.public_token_expires_at;
    if new.status in ('approved','declined') and old.status is distinct from new.status then
      raise exception 'Only the customer can approve or decline an estimate.';
    end if;
    new.approved_at := old.approved_at; new.declined_at := old.declined_at;
    new.signer_name := old.signer_name; new.chosen_option_id := old.chosen_option_id;
    new.chosen_kind := old.chosen_kind; new.chosen_total := old.chosen_total;
  else
    new.public_token_hash := old.public_token_hash;
    new.stripe_checkout_session_id := old.stripe_checkout_session_id;
    new.stripe_payment_intent_id := old.stripe_payment_intent_id;
    if old.status = 'paid' and new.status <> 'paid' then
      raise exception 'A paid invoice can''t be changed. Refund it in Stripe first.';
    end if;
    if new.status = 'paid' and old.status is distinct from 'paid' then
      raise exception 'Use Mark paid so the payment is recorded.';
    end if;
    new.amount_paid := old.amount_paid; new.paid_at := old.paid_at; new.paid_method := old.paid_method;
  end if;
  new.reminder_token_hash := old.reminder_token_hash;
  new.followup_count := old.followup_count;
  new.last_followup_at := old.last_followup_at;
  new.updated_at := now();
  return new;
end $$;

commit;

-- pg_cron jobs run outside the transaction above. Every 15 minutes the job
-- asks sales-followups to send what is due; it skips the call when no
-- company has follow-ups on. The function itself only sends from each
-- company's send hour until 8 PM in its time zone.
select cron.unschedule('rewash-sales-followups')
  where exists (select 1 from cron.job where jobname = 'rewash-sales-followups');
select cron.schedule(
  'rewash-sales-followups',
  '*/15 * * * *',
  $cron$
    select net.http_post(
      url := 'https://fnanozxzisjryotyntwl.supabase.co/functions/v1/sales-followups',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-rewash-cron-secret', (select secret from public.internal_cron_secrets where key = 'admin_notifications')
      ),
      body := '{"action":"tick"}'::jsonb,
      timeout_milliseconds := 60000
    )
    where exists (select 1 from public.organization_followup_settings where estimates_enabled or invoices_enabled);
  $cron$
);
