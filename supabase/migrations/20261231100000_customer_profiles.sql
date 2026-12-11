-- Richer customer profiles (members and one-time customers share records):
--   * more than one service address per customer, one of them primary
--     (properties gain a label like "Rental" and a gate code)
--   * customer_profiles: company name, lead source, tags, preferred way to
--     reach them, extra contacts (spouse, property manager...) and a billing
--     address when it differs from the service address
--   * customer_notes: private staff notes, pinned ones shown first
--   * organization_sales_settings.lead_sources: the company's own list
--   * technicians see the gate code on My day
-- Everything here is staff-only; members never see tags, lead source or notes.
-- Safe to run more than once.

begin;

-- 1. Service addresses ------------------------------------------------------------

alter table public.properties add column if not exists label text;
alter table public.properties add column if not exists gate_code text;

-- Staff add, edit and remove a customer's addresses.
create or replace function private.care_staff_can_member(p_member_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.members m
    where m.id = p_member_id
      and (private.has_organization_role(m.organization_id, array['owner','admin','staff']) or private.is_platform_owner())
  );
$$;

-- Adds another service address. The new row is a copy of the customer's
-- current home with the address fields replaced, so any required column the
-- table has (company, member...) is carried over.
create or replace function public.care_admin_add_property(
  p_member_id uuid,
  p_label text,
  p_address text,
  p_city text,
  p_state text,
  p_postal_code text,
  p_square_feet integer default null,
  p_gate_code text default null,
  p_access_notes text default null,
  p_make_primary boolean default false
)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid := gen_random_uuid();
  v_has_home boolean;
  v_fields jsonb;
begin
  if not private.care_staff_can_member(p_member_id) then
    raise exception 'You can only add addresses for your own company''s customers.' using errcode = '42501';
  end if;
  if coalesce(trim(p_address), '') = '' then
    raise exception 'Enter the street address.';
  end if;
  select exists (select 1 from public.properties where member_id = p_member_id) into v_has_home;
  v_fields := jsonb_build_object(
    'id', v_id,
    'member_id', p_member_id,
    'label', nullif(trim(coalesce(p_label, '')), ''),
    'address_line1', trim(p_address),
    'city', nullif(trim(coalesce(p_city, '')), ''),
    'state', nullif(trim(coalesce(p_state, '')), ''),
    'postal_code', nullif(trim(coalesce(p_postal_code, '')), ''),
    'square_feet', p_square_feet,
    'gate_code', nullif(trim(coalesce(p_gate_code, '')), ''),
    'access_notes', nullif(trim(coalesce(p_access_notes, '')), ''),
    'is_primary', not v_has_home,
    'created_at', now()
  );
  if v_has_home then
    insert into public.properties
    select (jsonb_populate_record(
      null::public.properties,
      (to_jsonb(src)
        -- Nothing about the other house comes along.
        - 'home_health' - 'health_summary' - 'watch_title' - 'watch_note'
        - 'latitude' - 'longitude' - 'updated_at')
      || v_fields
    )).*
    from public.properties src
    where src.member_id = p_member_id
    order by src.is_primary desc, src.created_at
    limit 1;
  else
    insert into public.properties
    select (jsonb_populate_record(null::public.properties, v_fields)).*;
  end if;
  if p_make_primary and v_has_home then
    perform public.care_admin_set_primary_property(v_id);
  end if;
  return v_id;
end;
$$;

create or replace function public.care_admin_set_primary_property(p_property_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_member uuid;
begin
  select member_id into v_member from public.properties where id = p_property_id;
  if v_member is null or not private.care_staff_can_member(v_member) then
    raise exception 'That address could not be found.' using errcode = '42501';
  end if;
  update public.properties set is_primary = false where member_id = v_member and id <> p_property_id and is_primary;
  update public.properties set is_primary = true where id = p_property_id;
end;
$$;

-- Removes an extra address. The primary one, and any address with visits,
-- touch-ups or agreements, stays (their history points at it).
create or replace function public.care_admin_remove_property(p_property_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_row public.properties;
begin
  select * into v_row from public.properties where id = p_property_id;
  if v_row.id is null or not private.care_staff_can_member(v_row.member_id) then
    raise exception 'That address could not be found.' using errcode = '42501';
  end if;
  if v_row.is_primary then
    raise exception 'Make another address primary before removing this one.';
  end if;
  if exists (select 1 from public.visits where property_id = p_property_id)
     or exists (select 1 from public.touchup_requests where property_id = p_property_id)
     or exists (select 1 from public.service_agreements where property_id = p_property_id) then
    raise exception 'This address has visits, touch-ups or an agreement, so it can''t be removed.';
  end if;
  delete from public.properties where id = p_property_id;
end;
$$;

revoke all on function public.care_admin_add_property(uuid, text, text, text, text, text, integer, text, text, boolean) from public, anon;
revoke all on function public.care_admin_set_primary_property(uuid) from public, anon;
revoke all on function public.care_admin_remove_property(uuid) from public, anon;
grant execute on function public.care_admin_add_property(uuid, text, text, text, text, text, integer, text, text, boolean) to authenticated;
grant execute on function public.care_admin_set_primary_property(uuid) to authenticated;
grant execute on function public.care_admin_remove_property(uuid) to authenticated;

-- 2. Profile extras ---------------------------------------------------------------

create table if not exists public.customer_profiles (
  member_id uuid primary key references public.members(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  company_name text,
  lead_source text,
  preferred_contact text check (preferred_contact in ('text', 'call', 'email')),
  tags text[] not null default '{}',
  -- [{ name, role, phone, email, notes }]
  contacts jsonb not null default '[]'::jsonb,
  billing_same boolean not null default true,
  billing_address_line1 text,
  billing_city text,
  billing_state text,
  billing_postal_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists customer_profiles_org_idx on public.customer_profiles (organization_id);

create table if not exists public.customer_notes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  body text not null check (length(trim(body)) > 0),
  pinned boolean not null default false,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists customer_notes_member_idx on public.customer_notes (member_id, pinned desc, created_at desc);

-- A profile or note must belong to the customer's own company.
create or replace function private.care_customer_row_same_company()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.members m where m.id = new.member_id and m.organization_id = new.organization_id) then
    raise exception 'That customer belongs to another company.' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists customer_profiles_same_company on public.customer_profiles;
create trigger customer_profiles_same_company
  before insert or update on public.customer_profiles
  for each row execute function private.care_customer_row_same_company();
drop trigger if exists customer_notes_same_company on public.customer_notes;
create trigger customer_notes_same_company
  before insert or update on public.customer_notes
  for each row execute function private.care_customer_row_same_company();

alter table public.customer_profiles enable row level security;
alter table public.customer_notes enable row level security;

drop policy if exists customer_profiles_staff on public.customer_profiles;
create policy customer_profiles_staff on public.customer_profiles
  for all to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner())
  with check (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());

drop policy if exists customer_notes_staff on public.customer_notes;
create policy customer_notes_staff on public.customer_notes
  for all to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner())
  with check (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());

grant select, insert, update, delete on public.customer_profiles to authenticated;
grant select, insert, update, delete on public.customer_notes to authenticated;

-- 3. The company's lead sources (null = the built-in list) ------------------------

alter table public.organization_sales_settings add column if not exists lead_sources jsonb;

-- 4. Technicians see the gate code on My day --------------------------------------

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
      'property', jsonb_build_object('address_line1', p.address_line1, 'city', p.city, 'state', p.state, 'access_notes', p.access_notes, 'gate_code', p.gate_code),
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
      'property', jsonb_build_object('address_line1', p.address_line1, 'city', p.city, 'state', p.state, 'access_notes', p.access_notes, 'gate_code', p.gate_code),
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
      'property', jsonb_build_object('address_line1', p.address_line1, 'city', p.city, 'state', p.state, 'access_notes', p.access_notes, 'gate_code', p.gate_code),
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

commit;
