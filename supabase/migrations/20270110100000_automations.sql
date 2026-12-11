-- Automations (Go High Level style) and direct lead capture.
--
--   * automations: a company's rules. One trigger (new lead, lead stage,
--     tag added, estimate sent/approved/declined, job finished, invoice paid,
--     started by hand) and a tree of steps (text, email, wait, wait for a
--     reply, if/else, tags, move stage, alert the team, end). Step rules live
--     in supabase/functions/_shared/automations.mjs.
--   * automation_runs: one person (lead or customer) going through one
--     automation. The database starts runs when a trigger happens; the
--     automations edge function walks them (every minute, and right away
--     when a run starts).
--   * automation_run_log: what each run did, step by step.
--   * A text from the person stops their runs when the automation says
--     "stop when they reply", or wakes a "wait for a reply" step. STOP from a
--     lead's number (someone who isn't a customer yet) marks the lead as
--     opted out so automations never text them again.
--   * Lead capture without Zapier:
--       organization_facebook_pages: a company's connected Facebook Page.
--         Facebook sends each new Lead Ads lead to the lead-intake function,
--         which saves it as a lead (origin facebook). The Page token never
--         leaves the server (column grants leave it out).
--       organization_lead_webhooks: a private link a website or any app can
--         post leads to (origin webhook). Only a hash of the key is stored.
--   * leads: tags, opted-out flag, Facebook lead id (no duplicates), new
--     origins facebook and webhook. New leads from Facebook and websites
--     alert the company like quote form leads do.
--
-- Staff (owner, admin, staff) manage their own company's automations.
-- Technicians and members can't see them.
--
-- Safe to run more than once.

begin;

-- 1. Leads: tags, opt-out, Facebook id, new origins ------------------------------

alter table public.leads add column if not exists tags text[] not null default '{}';
alter table public.leads add column if not exists sms_opted_out_at timestamptz;
alter table public.leads add column if not exists external_id text;
alter table public.leads add column if not exists external_form text;
alter table public.leads drop constraint if exists leads_origin_check;
alter table public.leads add constraint leads_origin_check
  check (origin in ('form','manual','facebook','webhook'));
create unique index if not exists leads_external_idx
  on public.leads (organization_id, external_id) where external_id is not null;

create or replace function private.care_notify_lead()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.origin in ('form','facebook','webhook') then
    perform private.care_admin_notify(
      new.organization_id, 'lead_received',
      case new.origin
        when 'facebook' then 'New Facebook lead: '
        when 'webhook' then 'New website lead: '
        else 'New quote request from ' end
        || coalesce(nullif(trim(new.first_name || ' ' || new.last_name), ''), 'someone'),
      concat_ws(' · ',
        nullif(array_to_string(new.services, ', '), ''),
        new.phone,
        nullif(concat_ws(', ', new.address_line1, new.city), ''),
        'Source: ' || coalesce(new.lead_source, 'Website')),
      'Leads', null, 'lead:' || new.id);
  end if;
  return new;
exception when others then
  raise warning 'lead notification skipped: %', sqlerrm;
  return new;
end $$;

-- 2. Automations --------------------------------------------------------------------

create table if not exists public.automations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null default 'New automation' check (length(name) <= 120),
  enabled boolean not null default false,
  trigger_type text not null default 'lead_created'
    check (trigger_type in ('lead_created','lead_stage','tag_added','estimate_sent','estimate_approved',
                            'estimate_declined','job_completed','invoice_paid','manual')),
  trigger_config jsonb not null default '{}'::jsonb,
  steps jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  stop_on_reply boolean not null default true,
  stop_when_booked boolean not null default true,
  allow_reentry boolean not null default false,
  time_zone text not null default 'America/New_York',
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists automations_org_idx on public.automations (organization_id, trigger_type) where enabled;

create table if not exists public.automation_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  automation_id uuid not null references public.automations(id) on delete cascade,
  lead_id uuid references public.leads(id) on delete set null,
  member_id uuid references public.members(id) on delete set null,
  estimate_id uuid references public.estimates(id) on delete set null,
  job_id uuid references public.jobs(id) on delete set null,
  invoice_id uuid references public.invoices(id) on delete set null,
  phone text,
  status text not null default 'waiting' check (status in ('waiting','running','done','stopped','failed')),
  step_path jsonb not null default '[0]'::jsonb,
  step_id text,
  waiting_for text check (waiting_for in ('time','reply','text_hours')),
  -- True once the run has started the wait at step_id (the next pass moves on).
  step_armed boolean not null default false,
  next_run_at timestamptz,
  locked_at timestamptz,
  last_reply_at timestamptz,
  stop_reason text,
  steps_done integer not null default 0,
  last_error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.automation_runs add column if not exists step_armed boolean not null default false;
create index if not exists automation_runs_due_idx on public.automation_runs (next_run_at) where status = 'waiting';
create index if not exists automation_runs_org_idx on public.automation_runs (organization_id, started_at desc);
create index if not exists automation_runs_auto_idx on public.automation_runs (automation_id, status);
create index if not exists automation_runs_lead_idx on public.automation_runs (lead_id);
create index if not exists automation_runs_member_idx on public.automation_runs (member_id);
create index if not exists automation_runs_phone_idx on public.automation_runs (organization_id, phone) where status in ('waiting','running');

create table if not exists public.automation_run_log (
  id bigint generated always as identity primary key,
  run_id uuid not null references public.automation_runs(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  step_id text,
  step_type text,
  status text not null default 'done',
  detail text,
  created_at timestamptz not null default now()
);
create index if not exists automation_run_log_run_idx on public.automation_run_log (run_id, id);

alter table public.automations enable row level security;
alter table public.automation_runs enable row level security;
alter table public.automation_run_log enable row level security;

drop policy if exists automations_staff on public.automations;
create policy automations_staff on public.automations
  for all to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner())
  with check (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());
drop policy if exists automation_runs_staff on public.automation_runs;
create policy automation_runs_staff on public.automation_runs
  for select to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());
drop policy if exists automation_run_log_staff on public.automation_run_log;
create policy automation_run_log_staff on public.automation_run_log
  for select to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());

revoke all on public.automations, public.automation_runs, public.automation_run_log from anon;
grant select, insert, update, delete on public.automations to authenticated;
grant select on public.automation_runs, public.automation_run_log to authenticated;

create or replace function private.care_automation_touch()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists care_automation_touch on public.automations;
create trigger care_automation_touch before update on public.automations
  for each row execute function private.care_automation_touch();

-- Turning an automation off or deleting it stops the people in it.
create or replace function private.care_automation_off()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.enabled and not new.enabled then
    update public.automation_runs
      set status = 'stopped', stop_reason = 'automation_off', finished_at = now(), next_run_at = null, updated_at = now()
      where automation_id = new.id and status in ('waiting','running');
  end if;
  return new;
end $$;
drop trigger if exists care_automation_off on public.automations;
create trigger care_automation_off after update of enabled on public.automations
  for each row execute function private.care_automation_off();

-- 3. Lead capture: Facebook Pages and the website lead link ----------------------------

create table if not exists public.organization_facebook_pages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  page_id text not null unique,
  page_name text,
  page_token text,
  status text not null default 'active' check (status in ('active','error')),
  connected_by uuid references auth.users(id) on delete set null,
  connected_at timestamptz not null default now(),
  last_lead_at timestamptz,
  leads_count integer not null default 0,
  last_error text,
  updated_at timestamptz not null default now()
);
create index if not exists organization_facebook_pages_org_idx on public.organization_facebook_pages (organization_id);
alter table public.organization_facebook_pages enable row level security;
drop policy if exists organization_facebook_pages_staff on public.organization_facebook_pages;
create policy organization_facebook_pages_staff on public.organization_facebook_pages
  for select to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());
revoke all on public.organization_facebook_pages from anon, authenticated;
-- Everything but the Page token.
grant select (id, organization_id, page_id, page_name, status, connected_at, last_lead_at, leads_count, last_error, updated_at)
  on public.organization_facebook_pages to authenticated;

-- Short-lived state for the Connect Facebook sign-in (server only).
create table if not exists public.facebook_connect_states (
  state_hash text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  pages jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes'
);
alter table public.facebook_connect_states enable row level security;
revoke all on public.facebook_connect_states from anon, authenticated;

create table if not exists public.organization_lead_webhooks (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  key_hash text not null unique,
  key_hint text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  leads_count integer not null default 0
);
alter table public.organization_lead_webhooks enable row level security;
drop policy if exists organization_lead_webhooks_staff on public.organization_lead_webhooks;
create policy organization_lead_webhooks_staff on public.organization_lead_webhooks
  for select to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());
revoke all on public.organization_lead_webhooks from anon, authenticated;
grant select (organization_id, key_hint, created_at, last_used_at, leads_count)
  on public.organization_lead_webhooks to authenticated;

-- 4. Starting runs -------------------------------------------------------------------

insert into public.internal_cron_secrets(key, secret)
values ('automations',
  replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- Asks the runner to go now (sent after the transaction commits).
create or replace function private.care_automation_kick()
returns void language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
begin
  perform net.http_post(
    url := 'https://fnanozxzisjryotyntwl.supabase.co/functions/v1/automations',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-rewash-cron-secret', (select secret from public.internal_cron_secrets where key = 'automations')
    ),
    body := '{"action":"tick"}'::jsonb,
    timeout_milliseconds := 60000
  );
exception when others then
  raise warning 'automation runner not called: %', sqlerrm;
end $$;

create or replace function private.care_phone_e164(p text)
returns text language sql immutable set search_path = ''
as $$
  select case
    when length(regexp_replace(coalesce(p, ''), '\D', '', 'g')) >= 10
      then '+1' || right(regexp_replace(p, '\D', '', 'g'), 10)
    end;
$$;

-- Starts every matching automation for this lead or customer. p_refs holds
-- source, stage, tag, estimate_id, job_id, invoice_id. Returns runs started.
create or replace function private.care_automation_fire(
  p_org uuid, p_trigger text, p_lead uuid, p_member uuid, p_refs jsonb default '{}'::jsonb,
  p_only uuid default null
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  a public.automations%rowtype;
  v_lead public.leads%rowtype;
  v_phone text;
  v_member uuid := p_member;
  v_count integer := 0;
begin
  if p_org is null or (p_lead is null and p_member is null) then return 0; end if;
  if p_lead is not null then
    select * into v_lead from public.leads where id = p_lead;
    v_member := coalesce(v_member, v_lead.member_id);
    v_phone := private.care_phone_e164(v_lead.phone);
  end if;
  if v_member is not null then
    -- A customer's open lead keeps lead stages and stop rules working.
    if p_lead is null then
      select * into v_lead from public.leads
        where member_id = v_member and organization_id = p_org
        order by (status in ('new','contacted','quoted')) desc, created_at desc limit 1;
    end if;
    v_phone := coalesce(private.care_phone_e164((select phone from public.members where id = v_member)), v_phone);
  end if;

  for a in
    select * from public.automations x
    where x.organization_id = p_org and x.enabled and x.trigger_type = p_trigger
      and jsonb_array_length(x.steps) > 0
      and (p_only is null or x.id = p_only)
      and (
        p_trigger not in ('lead_created','lead_stage','tag_added')
        or (p_trigger = 'lead_created' and (
              x.trigger_config -> 'sources' is null
              or jsonb_array_length(x.trigger_config -> 'sources') = 0
              or (x.trigger_config -> 'sources') ? coalesce(p_refs ->> 'source', '')))
        or (p_trigger = 'lead_stage' and x.trigger_config ->> 'stage' = p_refs ->> 'stage')
        or (p_trigger = 'tag_added' and lower(x.trigger_config ->> 'tag') = lower(p_refs ->> 'tag'))
      )
  loop
    -- One run at a time per person; once ever unless the automation allows repeats.
    if exists (
      select 1 from public.automation_runs r
      where r.automation_id = a.id
        and ((v_lead.id is not null and r.lead_id = v_lead.id) or (v_member is not null and r.member_id = v_member))
        and (r.status in ('waiting','running') or not a.allow_reentry)
    ) then
      continue;
    end if;
    insert into public.automation_runs (
      organization_id, automation_id, lead_id, member_id, estimate_id, job_id, invoice_id,
      phone, status, step_path, step_id, waiting_for, next_run_at
    ) values (
      p_org, a.id, v_lead.id, v_member,
      nullif(p_refs ->> 'estimate_id', '')::uuid, nullif(p_refs ->> 'job_id', '')::uuid, nullif(p_refs ->> 'invoice_id', '')::uuid,
      v_phone, 'waiting', '[0]'::jsonb, a.steps -> 0 ->> 'id', 'time', now()
    );
    v_count := v_count + 1;
  end loop;
  if v_count > 0 then perform private.care_automation_kick(); end if;
  return v_count;
exception when others then
  raise warning 'automations not started (%): %', p_trigger, sqlerrm;
  return 0;
end $$;

-- Leads: created, stage changed, tag added.
create or replace function private.care_automation_on_lead()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare t text;
begin
  if tg_op = 'INSERT' then
    perform private.care_automation_fire(new.organization_id, 'lead_created', new.id, null,
      jsonb_build_object('source', new.origin));
    if new.status <> 'new' then
      perform private.care_automation_fire(new.organization_id, 'lead_stage', new.id, null, jsonb_build_object('stage', new.status));
    end if;
  else
    if new.status is distinct from old.status then
      perform private.care_automation_fire(new.organization_id, 'lead_stage', new.id, null, jsonb_build_object('stage', new.status));
    end if;
  end if;
  foreach t in array coalesce(new.tags, '{}') loop
    if tg_op = 'INSERT' or not exists (select 1 from unnest(coalesce(old.tags, '{}')) o where lower(o) = lower(t)) then
      perform private.care_automation_fire(new.organization_id, 'tag_added', new.id, null, jsonb_build_object('tag', t));
    end if;
  end loop;
  return new;
exception when others then
  raise warning 'lead automations skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_automation_on_lead on public.leads;
create trigger care_automation_on_lead
  after insert or update of status, tags on public.leads
  for each row execute function private.care_automation_on_lead();

-- Customer tags (Customers > profile).
create or replace function private.care_automation_on_customer_tags()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare t text;
begin
  foreach t in array coalesce(new.tags, '{}') loop
    if tg_op = 'INSERT' or not exists (select 1 from unnest(coalesce(old.tags, '{}')) o where lower(o) = lower(t)) then
      perform private.care_automation_fire(new.organization_id, 'tag_added', null, new.member_id, jsonb_build_object('tag', t));
    end if;
  end loop;
  return new;
exception when others then
  raise warning 'tag automations skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_automation_on_customer_tags on public.customer_profiles;
create trigger care_automation_on_customer_tags
  after insert or update of tags on public.customer_profiles
  for each row execute function private.care_automation_on_customer_tags();

create or replace function private.care_automation_on_estimate()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    if new.status = 'sent' and old.status = 'draft' then
      perform private.care_automation_fire(new.organization_id, 'estimate_sent', null, new.member_id, jsonb_build_object('estimate_id', new.id));
    elsif new.status = 'approved' then
      perform private.care_automation_fire(new.organization_id, 'estimate_approved', null, new.member_id, jsonb_build_object('estimate_id', new.id));
    elsif new.status = 'declined' then
      perform private.care_automation_fire(new.organization_id, 'estimate_declined', null, new.member_id, jsonb_build_object('estimate_id', new.id));
    end if;
  end if;
  return new;
exception when others then
  raise warning 'estimate automations skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_automation_on_estimate on public.estimates;
create trigger care_automation_on_estimate
  after update of status on public.estimates
  for each row execute function private.care_automation_on_estimate();

create or replace function private.care_automation_on_job()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    perform private.care_automation_fire(new.organization_id, 'job_completed', null, new.member_id, jsonb_build_object('job_id', new.id));
  end if;
  return new;
exception when others then
  raise warning 'job automations skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_automation_on_job on public.jobs;
create trigger care_automation_on_job
  after update of status on public.jobs
  for each row execute function private.care_automation_on_job();

create or replace function private.care_automation_on_invoice()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'paid' and old.status is distinct from 'paid' then
    perform private.care_automation_fire(new.organization_id, 'invoice_paid', null, new.member_id, jsonb_build_object('invoice_id', new.id));
  end if;
  return new;
exception when others then
  raise warning 'invoice automations skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_automation_on_invoice on public.invoices;
create trigger care_automation_on_invoice
  after update of status on public.invoices
  for each row execute function private.care_automation_on_invoice();

-- 5. Replies and STOP ----------------------------------------------------------------

create or replace function private.care_automation_on_reply()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text := private.care_phone_e164(new.from_phone);
  v_word text := upper(regexp_replace(coalesce(new.body, ''), '[^A-Za-z]', '', 'g'));
begin
  if new.channel <> 'sms' or new.direction <> 'inbound' or v_phone is null then return new; end if;

  -- Leads who aren't customers yet: remember STOP / START.
  if v_word in ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT','OPTOUT','REVOKE') then
    update public.leads set sms_opted_out_at = now()
      where organization_id = new.organization_id and private.care_phone_e164(phone) = v_phone and sms_opted_out_at is null;
  elsif v_word in ('START','UNSTOP') then
    update public.leads set sms_opted_out_at = null
      where organization_id = new.organization_id and private.care_phone_e164(phone) = v_phone and sms_opted_out_at is not null;
  end if;

  update public.automation_runs r
    set last_reply_at = now(),
        status = case when a.stop_on_reply then 'stopped' else r.status end,
        stop_reason = case when a.stop_on_reply then 'replied' else r.stop_reason end,
        finished_at = case when a.stop_on_reply then now() else r.finished_at end,
        next_run_at = case when a.stop_on_reply then null
                           when r.waiting_for = 'reply' and r.status = 'waiting' then now()
                           else r.next_run_at end,
        updated_at = now()
    from public.automations a
    where a.id = r.automation_id and r.organization_id = new.organization_id
      and r.phone = v_phone and r.status in ('waiting','running');
  if found then perform private.care_automation_kick(); end if;
  return new;
exception when others then
  raise warning 'automation reply handling skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_automation_on_reply on public.messages;
create trigger care_automation_on_reply
  after insert on public.messages
  for each row execute function private.care_automation_on_reply();

-- 6. Staff actions -------------------------------------------------------------------

-- Start an automation for one lead or customer (any trigger type), now.
create or replace function public.care_admin_start_automation(p_automation_id uuid, p_lead_id uuid, p_member_id uuid default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare a public.automations%rowtype;
begin
  select * into a from public.automations where id = p_automation_id;
  if not found then raise exception 'Automation not found.'; end if;
  if not (private.has_organization_role(a.organization_id, array['owner','admin','staff']) or private.is_platform_owner()) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if not a.enabled then raise exception 'Turn this automation on first.'; end if;
  if p_lead_id is not null and not exists (select 1 from public.leads where id = p_lead_id and organization_id = a.organization_id) then
    raise exception 'That lead belongs to another company.' using errcode = '42501';
  end if;
  if p_member_id is not null and not exists (select 1 from public.members where id = p_member_id and organization_id = a.organization_id) then
    raise exception 'That customer belongs to another company.' using errcode = '42501';
  end if;
  return private.care_automation_fire(a.organization_id, a.trigger_type, p_lead_id, p_member_id,
    jsonb_build_object('source', coalesce(a.trigger_config -> 'sources' ->> 0, 'manual'),
                       'stage', a.trigger_config ->> 'stage', 'tag', a.trigger_config ->> 'tag'), a.id);
end $$;
revoke all on function public.care_admin_start_automation(uuid, uuid, uuid) from public, anon;
grant execute on function public.care_admin_start_automation(uuid, uuid, uuid) to authenticated;

create or replace function public.care_admin_stop_automation_run(p_run_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare r public.automation_runs%rowtype;
begin
  select * into r from public.automation_runs where id = p_run_id;
  if not found then raise exception 'Not found.'; end if;
  if not (private.has_organization_role(r.organization_id, array['owner','admin','staff']) or private.is_platform_owner()) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  update public.automation_runs
    set status = 'stopped', stop_reason = 'stopped_by_staff', finished_at = now(), next_run_at = null, updated_at = now()
    where id = p_run_id and status in ('waiting','running');
end $$;
revoke all on function public.care_admin_stop_automation_run(uuid) from public, anon;
grant execute on function public.care_admin_stop_automation_run(uuid) to authenticated;

-- The runner claims due runs so two ticks never run the same one.
create or replace function public.care_automation_claim(p_limit integer default 50)
returns setof public.automation_runs
language sql security definer set search_path = ''
as $$
  update public.automation_runs r
    set status = 'running', locked_at = now(), updated_at = now()
    where r.id in (
      select x.id from public.automation_runs x
      where (x.status = 'waiting' and x.next_run_at <= now())
         or (x.status = 'running' and x.locked_at < now() - interval '10 minutes')
      order by x.next_run_at nulls first
      limit greatest(1, least(p_limit, 200))
      for update skip locked
    )
    returning r.*;
$$;
revoke all on function public.care_automation_claim(integer) from public, anon, authenticated;
grant execute on function public.care_automation_claim(integer) to service_role;

commit;

-- Every minute, run what's due (skipped when nothing is waiting).
select cron.unschedule('rewash-automations')
  where exists (select 1 from cron.job where jobname = 'rewash-automations');
select cron.schedule(
  'rewash-automations',
  '* * * * *',
  $cron$
    select net.http_post(
      url := 'https://fnanozxzisjryotyntwl.supabase.co/functions/v1/automations',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-rewash-cron-secret', (select secret from public.internal_cron_secrets where key = 'automations')
      ),
      body := '{"action":"tick"}'::jsonb,
      timeout_milliseconds := 60000
    )
    where exists (
      select 1 from public.automation_runs
      where (status = 'waiting' and next_run_at <= now())
         or (status = 'running' and locked_at < now() - interval '10 minutes')
    );
  $cron$
);

-- Clear old Connect Facebook sign-ins once a day.
select cron.unschedule('rewash-facebook-states')
  where exists (select 1 from cron.job where jobname = 'rewash-facebook-states');
select cron.schedule('rewash-facebook-states', '17 4 * * *',
  $cron$ delete from public.facebook_connect_states where expires_at < now(); $cron$);
