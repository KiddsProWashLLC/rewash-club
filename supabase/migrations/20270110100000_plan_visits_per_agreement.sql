-- Each plan gets its own visits, and reminders follow a moved visit.
--
--   1. visits.agreement_id: the plan a visit belongs to. Before this, visits
--      were keyed by customer + year + visit number, so a customer's second
--      plan made no visits of its own and took over the first plan's visits.
--      Existing visits are given to the customer's FIRST signed plan (the one
--      that created them). A customer who already has a second signed plan
--      gets that plan's year-1 visits now.
--   2. care_create_service_year(member, property, year) still works for every
--      caller: it makes the year for each signed plan that doesn't have it.
--      care_create_agreement_year(agreement, property, year) makes one plan's
--      year. When a customer has two plans, each plan's visit titles end with
--      the plan name ("Initial Visit · House wash").
--   3. The next service year starts when the last visit of THAT plan's year is
--      done, and only for that plan.
--   4. visit_reminder_deliveries.scheduled_for: the visit day a reminder was
--      sent for. When a visit moves to another day, the member gets a fresh
--      reminder for the new day (before, a moved visit got no reminder).
--   5. Members can no longer call care_ensure_quarterly_visits directly (the
--      portal never used it; agreement acceptance calls it as the owner).
--   6. organizations.time_zone (Settings > Company). Schedule times, "today",
--      due dates and reminders use it. Every company stays Eastern until
--      someone changes it.
--   7. A person who is a customer of two companies with one email: the portal
--      asks which company, and portal actions say which customer record.
--   8. Agreement internal notes move to a staff-only table (a member could
--      read them on their own agreement before).
--   9. A job's invoice that a cash or check deposit paid in full says "cash"
--      or "check", not "card".
--  10. Staff can't mark a customer who texted STOP as opted in again.
--
-- Run once in the Supabase SQL editor after 20270109100000_bug_sweep_fixes.sql.
-- Safe to run more than once.

begin;

-- 1. Visits belong to a plan ------------------------------------------------------

alter table public.visits
  add column if not exists agreement_id uuid references public.service_agreements(id) on delete set null;
create index if not exists visits_agreement_idx on public.visits (agreement_id, service_year, quarter);

-- Existing visits were made by the customer's first signed plan.
update public.visits v
   set agreement_id = (
     select a.id from public.service_agreements a
      where a.member_id = v.member_id and a.accepted_at is not null
      order by a.accepted_at, a.created_at
      limit 1)
 where v.agreement_id is null;

alter table public.visits drop constraint if exists visits_member_year_sequence_unique;
drop index if exists public.visits_member_year_sequence_unique;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'visits_member_agreement_year_visit_unique') then
    alter table public.visits
      add constraint visits_member_agreement_year_visit_unique
      unique nulls not distinct (member_id, agreement_id, service_year, quarter);
  end if;
end $$;

-- 2. One plan's service year --------------------------------------------------------

create or replace function public.care_create_agreement_year(p_agreement_id uuid, p_property_id uuid, p_service_year integer)
returns void language plpgsql set search_path = '' as $$
declare
  a public.service_agreements;
  loop_number integer; visit_number integer := 0; v_visit_id uuid; v_inserted boolean; v_quarter integer; v_due date;
  v_slot timestamptz; v_tech text; v_start date; v_property uuid; v_suffix text := '';
  visit_titles constant text[] := array['Initial Visit','Second Visit','Third Visit','Fourth Visit'];
begin
  select * into a from public.service_agreements where id = p_agreement_id;
  if a.id is null or a.service_schedule is null then return; end if;
  v_start := coalesce(a.starts_on, a.accepted_at::date, current_date);
  v_property := coalesce(a.property_id, p_property_id);
  if v_property is null then
    select id into v_property from public.properties
     where member_id = a.member_id order by is_primary desc nulls last, created_at limit 1;
  end if;
  if v_property is null then return; end if;
  -- A customer with more than one signed plan: name the plan on its visits.
  if exists (select 1 from public.service_agreements o
              where o.member_id = a.member_id and o.id <> a.id and o.status = 'accepted') then
    v_suffix := ' · ' || coalesce(nullif(trim(a.title), ''), 'Plan');
  end if;

  for loop_number in 1..4 loop
    v_quarter := public.care_plan_quarter(v_start, loop_number);
    -- Plans with fewer than 4 visits: a quarter with no services gets no visit.
    if a.service_plan_id is not null and not exists (
      select 1 from jsonb_each(a.service_schedule) entry(key, value)
       where entry.key <> '_labels' and jsonb_typeof(entry.value) = 'array' and entry.value @> to_jsonb(v_quarter)
    ) then
      continue;
    end if;
    visit_number := visit_number + 1;
    if a.service_plan_id is not null and a.visit_spacing_months is not null then
      v_due := (v_start + make_interval(months => ((p_service_year - 1) * 12) + ((visit_number - 1) * a.visit_spacing_months)))::date;
    else
      v_due := (v_start + make_interval(months => ((p_service_year - 1) * 12) + ((loop_number - 1) * 3)))::date;
    end if;
    select s.slot_start, s.technician into v_slot, v_tech
      from public.care_balanced_visit_slot(a.member_id, v_property, v_due) s;

    insert into public.visits(member_id, agreement_id, property_id, service_year, quarter, calendar_quarter, title,
                              scheduled_start, scheduled_end, technician_name, status)
    values (a.member_id, a.id, v_property, p_service_year, visit_number, v_quarter, visit_titles[visit_number] || v_suffix,
            v_slot, v_slot + interval '2 hours', v_tech, 'scheduled')
    on conflict (member_id, agreement_id, service_year, quarter) do update set property_id = excluded.property_id
    returning id, (xmax = 0) into v_visit_id, v_inserted;

    -- Only a new visit, or one with an empty checklist, gets the plan's
    -- services. An existing checklist may hold staff changes and is kept.
    if v_inserted or not exists (select 1 from public.visit_services where visit_id = v_visit_id) then
      update public.visits set calendar_quarter = v_quarter where id = v_visit_id;
      insert into public.visit_services(visit_id, service_name, sort_order)
      select v_visit_id, entry.key, row_number() over (order by entry.ordinality) - 1
        from jsonb_each(a.service_schedule) with ordinality as entry(key, value, ordinality)
       where entry.key <> '_labels' and jsonb_typeof(entry.value) = 'array' and entry.value @> to_jsonb(v_quarter)
      on conflict(visit_id, service_name) do nothing;
    end if;
  end loop;
end $$;

-- Every caller that makes "the customer's" year now makes it for each signed
-- plan that doesn't have that year yet.
create or replace function public.care_create_service_year(p_member_id uuid, p_property_id uuid, p_service_year integer)
returns void language plpgsql set search_path = '' as $$
declare
  v_agreement uuid;
begin
  for v_agreement in
    select a.id from public.service_agreements a
     where a.member_id = p_member_id and a.status = 'accepted'
     order by a.accepted_at nulls last, a.created_at
  loop
    if not exists (select 1 from public.visits
                    where agreement_id = v_agreement and service_year = p_service_year) then
      perform public.care_create_agreement_year(v_agreement, p_property_id, p_service_year);
    end if;
  end loop;
end $$;

-- 3. Next service year, per plan ----------------------------------------------------

create or replace function public.care_roll_service_year_after_fourth_visit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed'
     and new.quarter = (select max(v.quarter) from public.visits v
                         where v.member_id = new.member_id
                           and v.agreement_id is not distinct from new.agreement_id
                           and v.service_year = new.service_year)
     and exists (select 1 from public.memberships ms where ms.member_id = new.member_id and ms.status = 'active') then
    if new.agreement_id is not null then
      if exists (select 1 from public.service_agreements a where a.id = new.agreement_id and a.status = 'accepted')
         and not exists (select 1 from public.visits v where v.agreement_id = new.agreement_id and v.service_year = new.service_year + 1) then
        perform public.care_create_agreement_year(new.agreement_id, new.property_id, new.service_year + 1);
      end if;
    elsif exists (select 1 from public.service_agreements a where a.member_id = new.member_id and a.status = 'accepted') then
      perform public.care_create_service_year(new.member_id, new.property_id, new.service_year + 1);
    end if;
    update public.memberships set current_year = greatest(current_year, new.service_year + 1) where member_id = new.member_id;
  end if;
  return new;
end $$;

revoke all on function public.care_create_agreement_year(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.care_create_service_year(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.care_roll_service_year_after_fourth_visit() from public, anon, authenticated;

-- Customers who already signed a second plan: make that plan's first year.
do $$
declare r record;
begin
  for r in
    select a.id, a.property_id from public.service_agreements a
     where a.status = 'accepted'
       and not exists (select 1 from public.visits v where v.agreement_id = a.id)
       and exists (select 1 from public.service_agreements o
                    where o.member_id = a.member_id and o.id <> a.id and o.status = 'accepted')
  loop
    perform public.care_create_agreement_year(r.id, r.property_id, 1);
  end loop;
end $$;

-- 4. Reminders follow a moved visit -------------------------------------------------

alter table public.visit_reminder_deliveries add column if not exists scheduled_for date;
-- Older reminders: the day they were for is the send day plus the days before.
update public.visit_reminder_deliveries
   set scheduled_for = ((coalesce(sent_at, created_at) at time zone 'America/New_York')::date + reminder_days)
 where scheduled_for is null;

-- 5. ----------------------------------------------------------------------------

revoke execute on function public.care_ensure_quarterly_visits(uuid, uuid) from authenticated;

-- 6. Each company's time zone -------------------------------------------------------
-- Settings > Company > Time zone. Eastern for every company until changed.

alter table public.organizations add column if not exists time_zone text not null default 'America/New_York';

-- The portal and public pages read it before showing dates.
create or replace function public.get_company_time_zone(p_organization_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(time_zone, ''), 'America/New_York') from public.organizations where id = p_organization_id
$$;
revoke all on function public.get_company_time_zone(uuid) from public;
grant execute on function public.get_company_time_zone(uuid) to anon, authenticated;

-- New visits are dated in the company's zone.
create or replace function public.care_balanced_visit_slot(p_member_id uuid, p_property_id uuid, p_due date)
returns table(slot_start timestamptz, technician text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_org uuid; v_zip text; v_day date; v_best date; v_best_score numeric; v_score numeric;
  v_count integer; v_near integer; v_best_count integer := 0; v_tech text;
  v_zone text;
  v_tomorrow date;
begin
  select organization_id into v_org from public.members where id = p_member_id;
  select coalesce(nullif(o.time_zone, ''), 'America/New_York') into v_zone from public.organizations o where o.id = v_org;
  v_zone := coalesce(v_zone, 'America/New_York');
  v_tomorrow := ((now() at time zone v_zone)::date + 1);
  select nullif(trim(postal_code), '') into v_zip from public.properties where id = p_property_id;

  for v_day in select generate_series(p_due - 3, p_due + 3, interval '1 day')::date loop
    continue when extract(isodow from v_day) in (6, 7) or v_day < v_tomorrow;
    select count(*), count(*) filter (where v_zip is not null and nullif(trim(pr.postal_code), '') = v_zip)
      into v_count, v_near
      from public.visits vi
      join public.members m on m.id = vi.member_id
      left join public.properties pr on pr.id = vi.property_id
     where m.organization_id = v_org
       and vi.status <> 'cancelled'
       and (vi.scheduled_start at time zone v_zone)::date = v_day;
    v_score := v_count * 10 - least(v_near, 3) * 15 + abs(v_day - p_due) * 4 + case when v_count >= 8 then 100 else 0 end;
    if v_best is null or v_score < v_best_score then
      v_best := v_day; v_best_score := v_score; v_best_count := v_count;
    end if;
  end loop;

  -- Due date in the past or no work day left in the window: keep the old rule
  -- (the due date, a weekend moved to Monday, 9 AM).
  if v_best is null then
    v_best := p_due;
    if extract(isodow from v_best) = 6 then v_best := v_best + 2;
    elsif extract(isodow from v_best) = 7 then v_best := v_best + 1; end if;
    v_best_count := 0;
  end if;

  if v_zip is not null then
    select vi.technician_name into v_tech
      from public.visits vi
      join public.members m on m.id = vi.member_id
      join public.properties pr on pr.id = vi.property_id
     where m.organization_id = v_org
       and vi.status <> 'cancelled'
       and nullif(trim(vi.technician_name), '') is not null
       and nullif(trim(pr.postal_code), '') = v_zip
       and (vi.scheduled_start at time zone v_zone)::date = v_best
     group by vi.technician_name
     order by count(*) desc, vi.technician_name
     limit 1;
  end if;

  slot_start := make_timestamptz(extract(year from v_best)::integer, extract(month from v_best)::integer,
    extract(day from v_best)::integer, case when v_best_count < 4 then 9 + 2 * v_best_count else 9 end, 0, 0, v_zone);
  technician := v_tech;
  return next;
end $$;

-- 7. One email, customer of two companies ------------------------------------------

-- The portal's "pick a company" list.
create or replace function public.care_my_portals()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(distinct jsonb_build_object('name', o.name, 'slug', o.slug)), '[]'::jsonb)
    from public.members m
    join public.organizations o on o.id = m.organization_id
   where m.auth_user_id = (select auth.uid())
      or (m.auth_user_id is null and lower(m.email) = lower(coalesce((select auth.jwt()->>'email'), '')))
$$;
revoke all on function public.care_my_portals() from public, anon;
grant execute on function public.care_my_portals() to authenticated;

-- The portal's "Deals and offers" switches say which customer record.
drop function if exists public.care_member_set_marketing(boolean, boolean);
create or replace function public.care_member_set_marketing(p_sms boolean, p_email boolean, p_member_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  m record;
  pref record;
  now_ts timestamptz := now();
begin
  select id, organization_id, phone into m from public.members
   where auth_user_id = auth.uid() and (p_member_id is null or id = p_member_id)
   order by created_at limit 1;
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
revoke all on function public.care_member_set_marketing(boolean, boolean, uuid) from public, anon;
grant execute on function public.care_member_set_marketing(boolean, boolean, uuid) to authenticated;

-- 8. Agreement internal notes: staff only ------------------------------------------
-- Members can read their own agreement row, so notes kept on it could be read
-- by the customer. Notes now live in their own staff-only table. The admin
-- screens still write service_agreements.internal_notes; a trigger moves the
-- text here and blanks the column.

create table if not exists public.service_agreement_notes (
  agreement_id uuid primary key,
  internal_notes text not null default '',
  updated_at timestamptz not null default now()
);
-- Deferred, so the notes row can be written while the agreement row is still
-- being inserted (the trigger below runs before the insert).
alter table public.service_agreement_notes drop constraint if exists service_agreement_notes_agreement_id_fkey;
alter table public.service_agreement_notes add constraint service_agreement_notes_agreement_id_fkey
  foreign key (agreement_id) references public.service_agreements(id) on delete cascade deferrable initially deferred;
alter table public.service_agreement_notes enable row level security;
drop policy if exists service_agreement_notes_staff on public.service_agreement_notes;
create policy service_agreement_notes_staff on public.service_agreement_notes
  for all to authenticated
  using (public.can_manage_member((select a.member_id from public.service_agreements a where a.id = agreement_id)))
  with check (public.can_manage_member((select a.member_id from public.service_agreements a where a.id = agreement_id)));
grant select, insert, update, delete on public.service_agreement_notes to authenticated;
revoke all on public.service_agreement_notes from anon;

-- Runs before the row is saved: copies the note to the staff table and blanks
-- it on the agreement row, without a second update of the agreement (which the
-- member guard trigger would refuse).
create or replace function private.care_move_agreement_notes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- A new agreement with no note: nothing to move. (Saving a blank note on an
  -- existing agreement does clear the staff note.)
  if tg_op = 'INSERT' and coalesce(new.internal_notes, '') = '' then return new; end if;
  -- Only staff (or the server) change notes; a member's edit leaves them alone.
  if coalesce((select auth.role()), '') = 'authenticated' and not public.can_manage_member(new.member_id) then
    new.internal_notes := '';
    return new;
  end if;
  insert into public.service_agreement_notes(agreement_id, internal_notes, updated_at)
  values (new.id, coalesce(new.internal_notes, ''), now())
  on conflict (agreement_id) do update set internal_notes = excluded.internal_notes, updated_at = now();
  -- The column is not null in some databases, so blank it rather than null it.
  new.internal_notes := '';
  return new;
end $$;
revoke all on function private.care_move_agreement_notes() from public, anon, authenticated;
drop trigger if exists service_agreements_move_notes on public.service_agreements;
create trigger service_agreements_move_notes
  before insert or update of internal_notes on public.service_agreements
  for each row when (new.internal_notes is not null)
  execute function private.care_move_agreement_notes();

-- Existing notes move now. The member guard trigger treats the SQL editor as a
-- member and refuses the update, so the guard is switched off just for this
-- one statement (inside this transaction) and switched back on.
insert into public.service_agreement_notes(agreement_id, internal_notes)
select id, internal_notes from public.service_agreements
 where internal_notes is not null and internal_notes <> ''
on conflict (agreement_id) do update set internal_notes = excluded.internal_notes;
do $$
declare t record; n text; names text[] := '{}';
begin
  for t in
    select tg.tgname from pg_trigger tg
     where tg.tgrelid = 'public.service_agreements'::regclass and not tg.tgisinternal
       and tg.tgenabled <> 'D'
  loop
    names := names || t.tgname::text;
    execute format('alter table public.service_agreements disable trigger %I', t.tgname);
  end loop;
  update public.service_agreements set internal_notes = '' where internal_notes is not null and internal_notes <> '';
  foreach n in array names loop
    execute format('alter table public.service_agreements enable trigger %I', n);
  end loop;
end $$;

-- 9. Invoice paid by a cash or check deposit says so (it said "card") -------------
-- Same as 20270106100000 otherwise; the due date uses the company's time zone.
create or replace function private.care_job_completed()
returns trigger language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare inv_id uuid; settings public.organization_sales_settings; member_name text;
  sub numeric := 0; taxable numeric := 0; disc numeric; tax numeric; line numeric; item jsonb;
  total numeric; dep numeric; fully_paid boolean;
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
  total := sub - disc + tax;
  dep := least(total, greatest(0, coalesce(new.deposit_paid, 0)));
  fully_paid := dep > 0 and dep >= total;
  insert into public.invoices (organization_id, member_id, job_id, estimate_id, title, items, discount, tax_rate,
    subtotal, tax, total, due_date, message, amount_paid, deposit_applied, status, paid_at, paid_method)
  values (new.organization_id, new.member_id, new.id, new.estimate_id, new.title, new.items, disc, coalesce(new.tax_rate, 0),
    sub, tax, total,
    ((now() at time zone coalesce((select nullif(o.time_zone, '') from public.organizations o where o.id = new.organization_id), 'America/New_York'))::date + settings.invoice_due_days),
    settings.invoice_message, dep, dep,
    case when fully_paid then 'paid' else 'draft' end,
    case when fully_paid then now() end,
    -- How the deposit was actually paid (cash or check deposits are not card).
    case when fully_paid then coalesce((
      select case when count(distinct p.method) = 1 then min(p.method) else 'other' end
        from public.payments p
       where p.job_id = new.id and p.status = 'paid' and p.method in ('card','cash','check','other')), 'other') end)
  returning id into inv_id;
  -- The deposit payments now belong to this invoice (refunds then reopen it).
  update public.payments set invoice_id = inv_id where job_id = new.id and invoice_id is null;
  select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) into member_name
  from public.members where id = new.member_id;
  if fully_paid then
    perform private.care_admin_notify(
      new.organization_id, 'invoice_ready',
      'Invoice paid by deposit for ' || coalesce(nullif(member_name, ''), 'a customer') || '''s ' || lower(new.title),
      'The job is done and the deposit covered the whole invoice. Nothing to collect.', 'Invoices', new.member_id,
      'invoice_ready:' || inv_id);
  elsif settings.auto_send_invoices then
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
      case when dep > 0 then 'The job is done. The deposit is already credited. Review the invoice and send it.'
           else 'The job is done. Review the invoice and send it.' end,
      'Invoices', new.member_id,
      'invoice_ready:' || inv_id);
  end if;
  return new;
exception when others then
  raise warning 'invoice not drafted for job %: %', new.id, sqlerrm;
  return new;
end $$;

-- 10. Only the customer can undo their STOP ----------------------------------------
-- Staff could mark a customer who texted STOP as opted in again from the
-- Inbox. Carriers require the customer to text START. Direct staff writes are
-- refused; START (twilio-inbound) and the customer's own agreement form still
-- work.

create or replace function private.care_keep_sms_stop()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated'
     and old.sms_consent_status = 'opted_out'
     and new.sms_consent_status is distinct from 'opted_out' then
    raise exception 'This customer texted STOP. They can text START to get texts again.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function private.care_keep_sms_stop() from public, anon, authenticated;
drop trigger if exists customer_prefs_keep_stop on public.customer_communication_preferences;
create trigger customer_prefs_keep_stop before update on public.customer_communication_preferences
  for each row execute function private.care_keep_sms_stop();

commit;
