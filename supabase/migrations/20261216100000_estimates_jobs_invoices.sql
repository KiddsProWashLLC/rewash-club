-- One-time work: price book, estimates with options, one-time jobs and
-- invoices (for one-time jobs and for service plan members).
--
--   * organization_service_catalog (Settings > Price book) gets a category,
--     a pricing unit (flat, each, sq ft, linear ft, hour), a minimum charge,
--     a taxable switch and an order.
--   * organization_sales_settings: plan discount, tax rate, how long
--     estimates stay valid, invoice due days, auto-send invoices, and the
--     next estimate / invoice numbers.
--   * estimates: one row per estimate. Its options (one-time sets of
--     services, and service plan options) are stored as JSON. Customers open
--     it from a private link and approve or decline it.
--   * jobs: one-time jobs. An approved one-time option becomes a job; it is
--     scheduled like a visit and shows on the technician's My day.
--   * invoices: one-time jobs and extras for plan members. Paid by card
--     from a private link (Stripe Checkout on the company's account), or
--     marked paid by cash or check. Plan subscription charges stay in
--     payments and are listed beside invoices.
--   * payments: gains invoice_id and method so invoice payments (card,
--     cash, check) count in Money collected.
--
-- Only the edge functions (service role) write public links, approvals and
-- payments. Company staff manage their own company's rows. Technicians reach
-- jobs only through the care_tech_* functions, as with visits.
--
-- Safe to run more than once.

begin;

-- 1. Price book ---------------------------------------------------------------

alter table public.organization_service_catalog add column if not exists category text;
alter table public.organization_service_catalog add column if not exists unit text not null default 'flat';
alter table public.organization_service_catalog add column if not exists minimum_cents integer not null default 0;
alter table public.organization_service_catalog add column if not exists taxable boolean not null default false;
alter table public.organization_service_catalog add column if not exists sort_order integer not null default 0;
alter table public.organization_service_catalog add column if not exists updated_at timestamptz not null default now();
alter table public.organization_service_catalog add column if not exists active boolean not null default true;
do $$ begin
  alter table public.organization_service_catalog
    add constraint organization_service_catalog_unit_check
    check (unit in ('flat','each','sqft','linear_ft','hour'));
exception when duplicate_object then null; end $$;

-- Staff can edit a saved service (earlier the screen could only add and remove).
drop policy if exists organization_service_catalog_staff_update on public.organization_service_catalog;
create policy organization_service_catalog_staff_update on public.organization_service_catalog
  for update to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
grant update on public.organization_service_catalog to authenticated;

-- 2. Sales settings -------------------------------------------------------------

create table if not exists public.organization_sales_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  plan_discount_percent numeric(5,2) not null default 20 check (plan_discount_percent between 0 and 90),
  plan_billing_frequency text not null default 'monthly' check (plan_billing_frequency in ('monthly','quarterly','annual')),
  tax_rate numeric(6,3) not null default 0 check (tax_rate between 0 and 30),
  estimate_valid_days integer not null default 30 check (estimate_valid_days between 1 and 365),
  invoice_due_days integer not null default 7 check (invoice_due_days between 0 and 120),
  auto_send_invoices boolean not null default false,
  estimate_message text,
  invoice_message text,
  next_estimate_number integer not null default 1001,
  next_invoice_number integer not null default 1001,
  updated_at timestamptz not null default now()
);
alter table public.organization_sales_settings enable row level security;
drop policy if exists organization_sales_settings_staff on public.organization_sales_settings;
create policy organization_sales_settings_staff on public.organization_sales_settings
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
drop policy if exists organization_sales_settings_admin_write on public.organization_sales_settings;
create policy organization_sales_settings_admin_write on public.organization_sales_settings
  for all to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  );
grant select, insert, update on public.organization_sales_settings to authenticated;

-- The next estimate or invoice number for a company (1001, 1002, ...).
create or replace function private.care_next_sales_number(p_organization_id uuid, p_kind text)
returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  insert into public.organization_sales_settings (organization_id) values (p_organization_id)
  on conflict (organization_id) do nothing;
  if p_kind = 'estimate' then
    update public.organization_sales_settings set next_estimate_number = next_estimate_number + 1
    where organization_id = p_organization_id returning next_estimate_number - 1 into n;
  else
    update public.organization_sales_settings set next_invoice_number = next_invoice_number + 1
    where organization_id = p_organization_id returning next_invoice_number - 1 into n;
  end if;
  return n;
end $$;
revoke all on function private.care_next_sales_number(uuid, text) from public, anon, authenticated;

-- 3. Estimates ------------------------------------------------------------------

create table if not exists public.estimates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  property_id uuid references public.properties(id) on delete set null,
  number integer,
  title text not null default 'Estimate',
  status text not null default 'draft'
    check (status in ('draft','sent','viewed','approved','declined')),
  -- [{ id, kind: one_time|plan, name, description, recommended, items: [...], discount,
  --    billing_frequency, plan_discount_percent, price_override, setup_amount }]
  options jsonb not null default '[]'::jsonb,
  tax_rate numeric(6,3) not null default 0,
  message text,
  internal_notes text,
  valid_until date,
  -- Agreement terms, benefits and visit labels to use if the customer picks a
  -- service plan option (copied from the company's template when it is sent).
  plan_defaults jsonb,
  public_token_hash text unique,
  public_token_expires_at timestamptz,
  sent_at timestamptz,
  viewed_at timestamptz,
  approved_at timestamptz,
  declined_at timestamptz,
  decline_reason text,
  signer_name text,
  chosen_option_id text,
  chosen_optional jsonb,
  chosen_total numeric(10,2),
  chosen_kind text check (chosen_kind in ('one_time','plan')),
  job_id uuid,
  agreement_id uuid references public.service_agreements(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists estimates_org_idx on public.estimates (organization_id, created_at desc);
create index if not exists estimates_member_idx on public.estimates (member_id);
create unique index if not exists estimates_org_number on public.estimates (organization_id, number);

-- 4. One-time jobs ----------------------------------------------------------------

create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  property_id uuid references public.properties(id) on delete set null,
  estimate_id uuid references public.estimates(id) on delete set null,
  title text not null default 'One-time job',
  status text not null default 'unscheduled'
    check (status in ('unscheduled','scheduled','on_the_way','in_progress','completed','cancelled')),
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  technician_name text,
  -- [{ id, name, description, unit, quantity, unit_price, minimum, taxable }]
  items jsonb not null default '[]'::jsonb,
  discount numeric(10,2) not null default 0,
  tax_rate numeric(6,3) not null default 0,
  total numeric(10,2) not null default 0,
  office_notes text,
  technician_note text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists jobs_org_idx on public.jobs (organization_id, scheduled_start);
create index if not exists jobs_member_idx on public.jobs (member_id);
do $$ begin
  alter table public.estimates add constraint estimates_job_id_fkey
    foreign key (job_id) references public.jobs(id) on delete set null;
exception when duplicate_object then null; end $$;

-- 5. Invoices ---------------------------------------------------------------------

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  job_id uuid references public.jobs(id) on delete set null,
  estimate_id uuid references public.estimates(id) on delete set null,
  agreement_id uuid references public.service_agreements(id) on delete set null,
  number integer,
  title text not null default 'Invoice',
  status text not null default 'draft'
    check (status in ('draft','sent','viewed','paid','void')),
  items jsonb not null default '[]'::jsonb,
  discount numeric(10,2) not null default 0,
  tax_rate numeric(6,3) not null default 0,
  subtotal numeric(10,2) not null default 0,
  tax numeric(10,2) not null default 0,
  total numeric(10,2) not null default 0,
  amount_paid numeric(10,2) not null default 0,
  issued_on date not null default ((now() at time zone 'America/New_York')::date),
  due_date date,
  message text,
  internal_notes text,
  public_token_hash text unique,
  sent_at timestamptz,
  viewed_at timestamptz,
  paid_at timestamptz,
  paid_method text check (paid_method in ('card','cash','check','other')),
  voided_at timestamptz,
  stripe_checkout_session_id text,
  stripe_payment_intent_id text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists invoices_org_idx on public.invoices (organization_id, created_at desc);
create index if not exists invoices_member_idx on public.invoices (member_id);
create unique index if not exists invoices_org_number on public.invoices (organization_id, number);
create unique index if not exists invoices_one_per_job on public.invoices (job_id)
  where job_id is not null and status <> 'void';

-- Payments: invoice payments (card through Stripe, cash or check by hand)
-- sit beside plan payments so Money collected counts all of them.
alter table public.payments add column if not exists invoice_id uuid references public.invoices(id) on delete set null;
alter table public.payments add column if not exists method text not null default 'card';
create index if not exists payments_invoice_idx on public.payments (invoice_id);

-- Numbers are given on insert.
create or replace function private.care_sales_number()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.number is null then
    new.number := private.care_next_sales_number(new.organization_id, tg_argv[0]);
  end if;
  return new;
end $$;
drop trigger if exists care_sales_number on public.estimates;
create trigger care_sales_number before insert on public.estimates
  for each row execute function private.care_sales_number('estimate');
drop trigger if exists care_sales_number on public.invoices;
create trigger care_sales_number before insert on public.invoices
  for each row execute function private.care_sales_number('invoice');

-- Rows must belong to the member's company.
create or replace function private.care_sales_same_company()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.members m where m.id = new.member_id and m.organization_id = new.organization_id) then
    raise exception 'That customer belongs to a different company.' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists care_sales_same_company on public.estimates;
create trigger care_sales_same_company before insert or update of member_id, organization_id on public.estimates
  for each row execute function private.care_sales_same_company();
drop trigger if exists care_sales_same_company on public.jobs;
create trigger care_sales_same_company before insert or update of member_id, organization_id on public.jobs
  for each row execute function private.care_sales_same_company();
drop trigger if exists care_sales_same_company on public.invoices;
create trigger care_sales_same_company before insert or update of member_id, organization_id on public.invoices
  for each row execute function private.care_sales_same_company();

-- 6. Access rules ------------------------------------------------------------------

alter table public.estimates enable row level security;
alter table public.jobs enable row level security;
alter table public.invoices enable row level security;

drop policy if exists estimates_staff on public.estimates;
create policy estimates_staff on public.estimates
  for all to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
drop policy if exists estimates_member_read on public.estimates;
create policy estimates_member_read on public.estimates
  for select to authenticated
  using (status <> 'draft' and member_id in (select m.id from public.members m where m.auth_user_id = (select auth.uid())));

drop policy if exists jobs_staff on public.jobs;
create policy jobs_staff on public.jobs
  for all to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
drop policy if exists jobs_member_read on public.jobs;
create policy jobs_member_read on public.jobs
  for select to authenticated
  using (member_id in (select m.id from public.members m where m.auth_user_id = (select auth.uid())));

drop policy if exists invoices_staff on public.invoices;
create policy invoices_staff on public.invoices
  for all to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
drop policy if exists invoices_member_read on public.invoices;
create policy invoices_member_read on public.invoices
  for select to authenticated
  using (status <> 'draft' and member_id in (select m.id from public.members m where m.auth_user_id = (select auth.uid())));

revoke all on public.estimates, public.jobs, public.invoices from anon;
grant select, insert, update, delete on public.estimates, public.jobs, public.invoices to authenticated;

-- Links, approvals and payments are written only by the edge functions.
-- Runs as the caller (not security definer) so current_user tells who is asking.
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
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists care_sales_protect on public.estimates;
create trigger care_sales_protect before update on public.estimates
  for each row execute function private.care_sales_protect();
drop trigger if exists care_sales_protect on public.invoices;
create trigger care_sales_protect before update on public.invoices
  for each row execute function private.care_sales_protect();

-- 7. Job finished -> invoice ---------------------------------------------------------

-- When a one-time job is completed (by the office or a technician), its
-- invoice is drafted from the job's services. If the company turned on
-- auto-send, the invoice is emailed and texted to the customer.
create or replace function private.care_job_completed()
returns trigger language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare inv_id uuid; settings public.organization_sales_settings; member_name text;
  sub numeric := 0; taxable numeric := 0; disc numeric; tax numeric; line numeric; item jsonb;
begin
  if new.status <> 'completed' or old.status = 'completed' then return new; end if;
  if exists (select 1 from public.invoices where job_id = new.id and status <> 'void') then return new; end if;
  insert into public.organization_sales_settings (organization_id) values (new.organization_id)
  on conflict (organization_id) do nothing;
  select * into settings from public.organization_sales_settings where organization_id = new.organization_id;
  for item in select * from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) loop
    line := greatest(
      round(coalesce(nullif(item->>'quantity','')::numeric, 1) * coalesce(nullif(item->>'unit_price','')::numeric, 0), 2),
      coalesce(nullif(item->>'minimum','')::numeric, 0));
    sub := sub + line;
    if coalesce((item->>'taxable')::boolean, false) then taxable := taxable + line; end if;
  end loop;
  if sub <= 0 then return new; end if; -- nothing to bill
  disc := least(sub, greatest(0, coalesce(new.discount, 0)));
  tax := case when sub > 0 then round(greatest(0, taxable - disc * taxable / sub) * coalesce(new.tax_rate, 0) / 100, 2) else 0 end;
  insert into public.invoices (organization_id, member_id, job_id, estimate_id, title, items, discount, tax_rate,
    subtotal, tax, total, due_date, message)
  values (new.organization_id, new.member_id, new.id, new.estimate_id, new.title, new.items, disc, coalesce(new.tax_rate, 0),
    sub, tax, sub - disc + tax,
    ((now() at time zone 'America/New_York')::date + settings.invoice_due_days),
    settings.invoice_message)
  returning id into inv_id;
  select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) into member_name
  from public.members where id = new.member_id;
  if settings.auto_send_invoices then
    begin
      perform net.http_post(
        url := 'https://fnanozxzisjryotyntwl.supabase.co/functions/v1/sales-send',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-rewash-cron-secret', (select secret from public.internal_cron_secrets where key = 'admin_notifications')),
        body := jsonb_build_object('action', 'auto_send_invoice', 'invoice_id', inv_id),
        timeout_milliseconds := 30000);
    exception when others then
      raise warning 'invoice auto-send not queued: %', sqlerrm;
    end;
  else
    perform private.care_admin_notify(
      new.organization_id, 'invoice_ready',
      'Invoice ready for ' || coalesce(nullif(member_name, ''), 'a customer') || '''s ' || lower(new.title),
      'The job is done. Review the invoice and send it.', 'Invoices', new.member_id,
      'invoice_ready:' || inv_id);
  end if;
  return new;
exception when others then
  raise warning 'invoice not drafted for job %: %', new.id, sqlerrm;
  return new;
end $$;
drop trigger if exists care_job_completed on public.jobs;
create trigger care_job_completed after update of status on public.jobs
  for each row execute function private.care_job_completed();

-- A job given a date moves from Unscheduled to Scheduled (and back).
create or replace function private.care_job_dates()
returns trigger language plpgsql as $$
begin
  if new.scheduled_start is not null and new.status = 'unscheduled' then new.status := 'scheduled'; end if;
  if new.scheduled_start is null and new.status = 'scheduled' then new.status := 'unscheduled'; end if;
  if new.status = 'completed' and new.completed_at is null then new.completed_at := now(); end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists care_job_dates on public.jobs;
create trigger care_job_dates before insert or update on public.jobs
  for each row execute function private.care_job_dates();

-- 8. Technicians: one-time jobs on My day --------------------------------------------

alter table public.photos add column if not exists job_id uuid references public.jobs(id) on delete set null;
create index if not exists photos_job_idx on public.photos (job_id);

do $$ begin
  alter table public.schedule_change_requests drop constraint if exists schedule_change_requests_kind_check;
  alter table public.schedule_change_requests
    add constraint schedule_change_requests_kind_check check (kind in ('visit','touchup','job'));
end $$;
drop trigger if exists care_settle_change_requests on public.jobs;
create trigger care_settle_change_requests after update of scheduled_start on public.jobs
  for each row execute function private.care_settle_change_requests('job');

create or replace function private.care_tech_job(p_kind text, p_id uuid)
returns table (member_id uuid, organization_id uuid, property_id uuid, title text, status text, scheduled_start timestamptz)
language sql stable security definer set search_path = public, pg_temp
as $$
  with me as (select * from private.care_my_technician())
  select v.member_id, m.organization_id, v.property_id, coalesce(v.title, 'Visit'), v.status, v.scheduled_start
  from public.visits v
  join public.members m on m.id = v.member_id
  join me on me.organization_id = m.organization_id
  where p_kind = 'visit' and v.id = p_id
    and private.care_same_name(v.technician_name, me.full_name)
  union all
  select t.member_id, m.organization_id, t.property_id, coalesce(t.issue_type, 'Touch-up'), t.status, t.scheduled_start
  from public.touchup_requests t
  join public.members m on m.id = t.member_id
  join me on me.organization_id = m.organization_id
  where p_kind = 'touchup' and t.id = p_id
    and private.care_same_name(t.assigned_staff_name, me.full_name)
  union all
  select j.member_id, j.organization_id, j.property_id, j.title, j.status, j.scheduled_start
  from public.jobs j
  join me on me.organization_id = j.organization_id
  where p_kind = 'job' and j.id = p_id
    and private.care_same_name(j.technician_name, me.full_name);
$$;
revoke all on function private.care_tech_job(text, uuid) from public, anon;
grant execute on function private.care_tech_job(text, uuid) to authenticated;

create or replace function public.care_tech_jobs(p_from timestamptz, p_to timestamptz)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with me as (select * from private.care_my_technician()),
  visit_jobs as (
    select jsonb_build_object(
      'kind', 'visit', 'id', v.id, 'member_id', v.member_id, 'property_id', v.property_id,
      'title', coalesce(v.title, 'Visit'), 'status', v.status,
      'scheduled_start', v.scheduled_start, 'scheduled_end', v.scheduled_end,
      'technician_note', v.technician_note,
      'preparation_instructions', v.preparation_instructions,
      'report_published', v.report_published_at is not null,
      'member', jsonb_build_object('first_name', m.first_name, 'last_name', m.last_name, 'phone', m.phone),
      'property', jsonb_build_object('address_line1', p.address_line1, 'city', p.city, 'state', p.state, 'access_notes', p.access_notes),
      'services', coalesce((
        select jsonb_agg(jsonb_build_object('id', s.id, 'service_name', s.service_name, 'completed', s.completed, 'sort_order', s.sort_order) order by s.sort_order, s.service_name)
        from public.visit_services s where s.visit_id = v.id), '[]'::jsonb),
      'photos', coalesce((
        select jsonb_agg(jsonb_build_object('id', ph.id, 'stage', ph.stage, 'caption', ph.caption) order by ph.storage_path)
        from public.photos ph where ph.visit_id = v.id), '[]'::jsonb),
      'change_request', (
        select jsonb_build_object('id', r.id, 'suggested_day', r.suggested_day, 'reason', r.reason)
        from public.schedule_change_requests r
        where r.kind = 'visit' and r.target_id = v.id and r.status = 'pending' limit 1)
    ) as job, v.scheduled_start
    from public.visits v
    join public.members m on m.id = v.member_id
    join me on me.organization_id = m.organization_id
    left join public.properties p on p.id = v.property_id
    where private.care_same_name(v.technician_name, me.full_name)
      and v.scheduled_start >= p_from and v.scheduled_start < p_to
      and v.status <> 'cancelled'
  ),
  touchup_jobs as (
    select jsonb_build_object(
      'kind', 'touchup', 'id', t.id, 'member_id', t.member_id, 'property_id', t.property_id,
      'title', coalesce(t.issue_type, 'Touch-up'), 'status', t.status,
      'scheduled_start', t.scheduled_start, 'scheduled_end', t.scheduled_end,
      'description', t.description,
      'technician_note', t.technician_note,
      'member', jsonb_build_object('first_name', m.first_name, 'last_name', m.last_name, 'phone', m.phone),
      'property', jsonb_build_object('address_line1', p.address_line1, 'city', p.city, 'state', p.state, 'access_notes', p.access_notes),
      'services', '[]'::jsonb,
      'photos', coalesce((
        select jsonb_agg(jsonb_build_object('id', ph.id, 'stage', ph.stage, 'caption', ph.caption) order by ph.storage_path)
        from public.photos ph where ph.touchup_id = t.id), '[]'::jsonb),
      'change_request', (
        select jsonb_build_object('id', r.id, 'suggested_day', r.suggested_day, 'reason', r.reason)
        from public.schedule_change_requests r
        where r.kind = 'touchup' and r.target_id = t.id and r.status = 'pending' limit 1)
    ) as job, t.scheduled_start
    from public.touchup_requests t
    join public.members m on m.id = t.member_id
    join me on me.organization_id = m.organization_id
    left join public.properties p on p.id = t.property_id
    where private.care_same_name(t.assigned_staff_name, me.full_name)
      and t.scheduled_start >= p_from and t.scheduled_start < p_to
      and t.status not in ('declined', 'paid_service_recommended')
  ),
  one_time_jobs as (
    -- Services only (names and amounts), never prices.
    select jsonb_build_object(
      'kind', 'job', 'id', j.id, 'member_id', j.member_id, 'property_id', j.property_id,
      'title', j.title, 'status', j.status,
      'scheduled_start', j.scheduled_start, 'scheduled_end', j.scheduled_end,
      'description', j.office_notes,
      'technician_note', j.technician_note,
      'member', jsonb_build_object('first_name', m.first_name, 'last_name', m.last_name, 'phone', m.phone),
      'property', jsonb_build_object('address_line1', p.address_line1, 'city', p.city, 'state', p.state, 'access_notes', p.access_notes),
      'services', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', null, 'completed', false, 'sort_order', ord,
          'service_name', (i->>'name') || case coalesce(i->>'unit', 'flat')
            when 'each' then ' (x' || coalesce(nullif(i->>'quantity', ''), '1') || ')'
            when 'sqft' then ' (' || coalesce(nullif(i->>'quantity', ''), '1') || ' sq ft)'
            when 'linear_ft' then ' (' || coalesce(nullif(i->>'quantity', ''), '1') || ' linear ft)'
            when 'hour' then ' (' || coalesce(nullif(i->>'quantity', ''), '1') || ' hr)'
            else '' end) order by ord)
        from jsonb_array_elements(j.items) with ordinality as x(i, ord)), '[]'::jsonb),
      'photos', coalesce((
        select jsonb_agg(jsonb_build_object('id', ph.id, 'stage', ph.stage, 'caption', ph.caption) order by ph.storage_path)
        from public.photos ph where ph.job_id = j.id), '[]'::jsonb),
      'change_request', (
        select jsonb_build_object('id', r.id, 'suggested_day', r.suggested_day, 'reason', r.reason)
        from public.schedule_change_requests r
        where r.kind = 'job' and r.target_id = j.id and r.status = 'pending' limit 1)
    ) as job, j.scheduled_start
    from public.jobs j
    join me on me.organization_id = j.organization_id
    join public.members m on m.id = j.member_id
    left join public.properties p on p.id = j.property_id
    where private.care_same_name(j.technician_name, me.full_name)
      and j.scheduled_start >= p_from and j.scheduled_start < p_to
      and j.status <> 'cancelled'
  )
  select coalesce(jsonb_agg(job order by scheduled_start), '[]'::jsonb)
  from (select * from visit_jobs union all select * from touchup_jobs union all select * from one_time_jobs) jobs;
$$;
revoke all on function public.care_tech_jobs(timestamptz, timestamptz) from public, anon;
grant execute on function public.care_tech_jobs(timestamptz, timestamptz) to authenticated;

create or replace function public.care_tech_set_status(p_kind text, p_id uuid, p_status text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare job record; me public.technicians; program text; member_name text; copy text;
begin
  select * into me from private.care_my_technician();
  select * into job from private.care_tech_job(p_kind, p_id);
  if job.member_id is null then raise exception 'This job is not assigned to you.' using errcode = '42501'; end if;
  if p_status not in ('on_the_way','in_progress','completed') then raise exception 'Unsupported status.'; end if;
  if job.status in ('completed','cancelled','declined') then raise exception 'This job is already closed.'; end if;

  if p_kind = 'visit' then
    update public.visits set status = p_status, updated_at = now(),
      completed_at = case when p_status = 'completed' then now() else completed_at end
    where id = p_id;
  elsif p_kind = 'job' then
    update public.jobs set status = p_status,
      completed_at = case when p_status = 'completed' then now() else completed_at end
    where id = p_id;
  else
    update public.touchup_requests set status = p_status, updated_at = now(),
      completed_at = case when p_status = 'completed' then now() else completed_at end
    where id = p_id;
  end if;

  -- One-time customers don't use the member portal, so jobs make no portal alert.
  if p_kind <> 'job' then
    select coalesce(o.program_name, 'service plan') into program
    from public.organizations o where o.id = job.organization_id;
    copy := case p_status
      when 'on_the_way' then 'Your technician is on the way.'
      when 'in_progress' then case when p_kind = 'visit' then 'Work has started on your ' || program || ' visit.' else 'Work has started on your touch-up.' end
      else case when p_kind = 'visit' then 'Your ' || program || ' visit has been completed. The report will be available after it is reviewed.' else 'Your touch-up has been completed.' end
    end;
    begin
      insert into public.notifications (member_id, title, body, kind, target_type, target_id)
      values (job.member_id,
        job.title || ': ' || initcap(replace(p_status, '_', ' ')),
        copy, case when p_kind = 'visit' then 'visit' else 'touchup' end, p_kind, p_id);
    exception when others then
      raise warning 'member portal alert skipped: %', sqlerrm;
    end;
  end if;

  if p_status = 'completed' then
    select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) into member_name
    from public.members where id = job.member_id;
    perform private.care_admin_notify(
      job.organization_id, 'tech_job_completed',
      me.full_name || ' completed ' || coalesce(nullif(member_name, ''), 'a member') || '''s ' || lower(job.title),
      case when p_kind = 'visit' then 'Review the checklist and photos, then publish the report.'
        when p_kind = 'job' then 'Its invoice is ready in Invoices.' else null end,
      case when p_kind = 'visit' then 'Visits' when p_kind = 'job' then 'Jobs' else 'Operations' end,
      job.member_id, 'tech_job_completed:' || p_kind || ':' || p_id);
  end if;
  return jsonb_build_object('ok', true, 'status', p_status);
end $$;
revoke all on function public.care_tech_set_status(text, uuid, text) from public, anon;
grant execute on function public.care_tech_set_status(text, uuid, text) to authenticated;

create or replace function public.care_tech_save_note(p_kind text, p_id uuid, p_note text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare job record;
begin
  select * into job from private.care_tech_job(p_kind, p_id);
  if job.member_id is null then raise exception 'This job is not assigned to you.' using errcode = '42501'; end if;
  if p_kind = 'visit' then
    update public.visits set technician_note = nullif(btrim(left(p_note, 4000)), ''), updated_at = now()
    where id = p_id and report_published_at is null;
    if not found then raise exception 'This report is already published. Ask the office to change the note.'; end if;
  elsif p_kind = 'job' then
    update public.jobs set technician_note = nullif(btrim(left(p_note, 4000)), '') where id = p_id;
  else
    update public.touchup_requests set technician_note = nullif(btrim(left(p_note, 4000)), ''), updated_at = now()
    where id = p_id;
  end if;
end $$;
revoke all on function public.care_tech_save_note(text, uuid, text) from public, anon;
grant execute on function public.care_tech_save_note(text, uuid, text) to authenticated;

create or replace function public.care_tech_add_photo(p_kind text, p_id uuid, p_storage_path text, p_stage text, p_caption text)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare job record; new_id uuid;
begin
  select * into job from private.care_tech_job(p_kind, p_id);
  if job.member_id is null then raise exception 'This job is not assigned to you.' using errcode = '42501'; end if;
  if split_part(p_storage_path, '/', 1) <> job.member_id::text or split_part(p_storage_path, '/', 2) <> p_id::text then
    raise exception 'Photo is not in this job''s folder.';
  end if;
  insert into public.photos (member_id, property_id, visit_id, touchup_id, job_id, storage_path, caption, category, stage)
  values (job.member_id, job.property_id,
    case when p_kind = 'visit' then p_id end,
    case when p_kind = 'touchup' then p_id end,
    case when p_kind = 'job' then p_id end,
    p_storage_path, left(coalesce(nullif(btrim(p_caption), ''), initcap(p_stage) || ' service photo'), 300),
    case when p_kind = 'visit' then 'Service visit' when p_kind = 'job' then 'One-time job' else 'Touch-up' end,
    case when p_stage in ('before','after','other') then p_stage else 'other' end)
  returning id into new_id;
  return new_id;
end $$;
revoke all on function public.care_tech_add_photo(text, uuid, text, text, text) from public, anon;
grant execute on function public.care_tech_add_photo(text, uuid, text, text, text) to authenticated;

create or replace function private.care_tech_can_upload(p_name text)
returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare parts text[] := storage.foldername(p_name); job_id uuid; job record;
begin
  if array_length(parts, 1) < 2 then return false; end if;
  if parts[2] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  job_id := parts[2]::uuid;
  select * into job from private.care_tech_job('visit', job_id);
  if job.member_id is null then select * into job from private.care_tech_job('touchup', job_id); end if;
  if job.member_id is null then select * into job from private.care_tech_job('job', job_id); end if;
  return job.member_id is not null and job.member_id::text = parts[1];
end $$;
revoke all on function private.care_tech_can_upload(text) from public, anon;
grant execute on function private.care_tech_can_upload(text) to authenticated;

-- Renaming a technician keeps their upcoming one-time jobs assigned too.
create or replace function public.care_rename_technician(p_technician_id uuid, p_full_name text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare t public.technicians; new_name text := btrim(coalesce(p_full_name, ''));
begin
  select * into t from public.technicians where id = p_technician_id;
  if t.id is null then raise exception 'Technician not found.'; end if;
  if not (private.has_organization_role(t.organization_id, array['owner','admin']) or private.is_platform_owner()) then
    raise exception 'Only owners and admins can rename technicians.' using errcode = '42501';
  end if;
  if new_name = '' then raise exception 'Enter a name.'; end if;
  update public.technicians set full_name = new_name, updated_at = now() where id = t.id;
  update public.visits v set technician_name = new_name, updated_at = now()
  from public.members m
  where m.id = v.member_id and m.organization_id = t.organization_id
    and private.care_same_name(v.technician_name, t.full_name)
    and v.status not in ('completed','cancelled');
  update public.touchup_requests x set assigned_staff_name = new_name, updated_at = now()
  from public.members m
  where m.id = x.member_id and m.organization_id = t.organization_id
    and private.care_same_name(x.assigned_staff_name, t.full_name)
    and x.status not in ('completed','declined');
  update public.jobs j set technician_name = new_name
  where j.organization_id = t.organization_id
    and private.care_same_name(j.technician_name, t.full_name)
    and j.status not in ('completed','cancelled');
end $$;
revoke all on function public.care_rename_technician(uuid, text) from public, anon;
grant execute on function public.care_rename_technician(uuid, text) to authenticated;

commit;
