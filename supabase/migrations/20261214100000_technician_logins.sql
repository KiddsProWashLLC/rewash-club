-- Technician logins.
--
-- Technicians sign in at app.rewashclub.com and see only the visits and
-- touch-ups assigned to them ("My day"). They can mark On my way / Start /
-- Complete, tick the checklist, add photos and notes, flag a problem, and ask
-- for a job to be moved ("Can't make it"). They never see prices, billing,
-- agreements, settings, the inbox or any other customer.
--
-- How that is enforced in the database, not just hidden on screen:
--   * A technician is NOT added to organization_users and their login carries
--     no organization_id. Every existing staff rule (organization_users,
--     has_organization_role, can_manage_member, the login's organization_id)
--     therefore gives them nothing. Their login only says role = technician.
--   * Everything a technician can do goes through the care_tech_* functions
--     below. Each one first checks that the job is in the technician's company
--     and assigned to them by name (visits.technician_name or
--     touchup_requests.assigned_staff_name), and that they are still active.
--   * The only direct table access added is a storage rule that lets them
--     upload photos into the folder of a job assigned to them.
--
-- Also adds schedule_change_requests ("Can't make it" requests that wait for
-- an admin in Schedule > Needs attention) and three admin alert events:
-- tech_job_completed, tech_problem, tech_reschedule_request.
--
-- Safe to run more than once.

begin;

-- 1. The team's technicians ---------------------------------------------------

create table if not exists public.technicians (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  auth_user_id uuid unique references auth.users(id) on delete set null,
  full_name text not null check (length(btrim(full_name)) > 0),
  email text,
  phone text,
  active boolean not null default true,
  invited_at timestamptz,
  last_sign_in_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists technicians_org_name_unique
  on public.technicians (organization_id, lower(btrim(full_name)));
create unique index if not exists technicians_org_email_unique
  on public.technicians (organization_id, lower(btrim(email)))
  where email is not null and btrim(email) <> '';

alter table public.technicians enable row level security;

-- Owners and admins manage the team; staff can see who is on it (for the
-- technician dropdown). A technician reads their own row through care_tech_me().
drop policy if exists technicians_staff_read on public.technicians;
create policy technicians_staff_read on public.technicians
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
drop policy if exists technicians_admin_write on public.technicians;
create policy technicians_admin_write on public.technicians
  for all to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  );
grant select, insert, update, delete on public.technicians to authenticated;

-- A private note from the technician on a touch-up (visits already have
-- technician_note, which goes into the member's report when it's published).
alter table public.touchup_requests add column if not exists technician_note text;

-- Touch-up columns from earlier updates (20261208170000, 20261212100000), in
-- case those weren't run. Adding them again does nothing.
alter table public.touchup_requests add column if not exists assigned_staff_name text;
alter table public.touchup_requests add column if not exists scheduled_start timestamptz;
alter table public.touchup_requests add column if not exists scheduled_end timestamptz;
alter table public.touchup_requests add column if not exists completed_at timestamptz;
alter table public.touchup_requests add column if not exists updated_at timestamptz not null default now();

-- 2. "Can't make it" requests -----------------------------------------------

create table if not exists public.schedule_change_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('visit','touchup')),
  target_id uuid not null,
  member_id uuid references public.members(id) on delete cascade,
  technician_id uuid references public.technicians(id) on delete set null,
  technician_name text,
  current_start timestamptz,
  suggested_day date,
  reason text,
  status text not null default 'pending' check (status in ('pending','approved','declined','withdrawn')),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists schedule_change_requests_org_pending_idx
  on public.schedule_change_requests (organization_id, created_at desc)
  where status = 'pending';
-- One open request per job at a time.
create unique index if not exists schedule_change_requests_one_pending
  on public.schedule_change_requests (kind, target_id)
  where status = 'pending';

alter table public.schedule_change_requests enable row level security;
drop policy if exists schedule_change_requests_staff on public.schedule_change_requests;
create policy schedule_change_requests_staff on public.schedule_change_requests
  for all to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
grant select, update on public.schedule_change_requests to authenticated;

-- When a job's date changes by any route (Reschedule panel, calendar drag,
-- rain day), an open "Can't make it" request for it is settled.
create or replace function private.care_settle_change_requests()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.scheduled_start is distinct from old.scheduled_start then
    update public.schedule_change_requests
    set status = 'approved', resolved_at = now(), resolved_by = (select auth.uid())
    where kind = tg_argv[0] and target_id = new.id and status = 'pending';
  end if;
  return new;
exception when others then
  raise warning 'change request not settled: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_settle_change_requests on public.visits;
create trigger care_settle_change_requests after update of scheduled_start on public.visits
  for each row execute function private.care_settle_change_requests('visit');
drop trigger if exists care_settle_change_requests on public.touchup_requests;
create trigger care_settle_change_requests after update of scheduled_start on public.touchup_requests
  for each row execute function private.care_settle_change_requests('touchup');

-- 3. Who is this technician, and is this job theirs? --------------------------

create or replace function private.care_same_name(a text, b text)
returns boolean language sql immutable as $$
  select nullif(lower(btrim(coalesce(a, ''))), '') = nullif(lower(btrim(coalesce(b, ''))), '');
$$;

create or replace function private.care_my_technician()
returns public.technicians
language sql stable security definer set search_path = public, pg_temp
as $$
  select t.* from public.technicians t
  where t.auth_user_id = (select auth.uid()) and t.active
  limit 1;
$$;
revoke all on function private.care_my_technician() from public, anon;
grant execute on function private.care_my_technician() to authenticated;

-- The job's member and company, if the job is assigned to the signed-in
-- technician. Returns no row otherwise.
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
    and private.care_same_name(t.assigned_staff_name, me.full_name);
$$;
revoke all on function private.care_tech_job(text, uuid) from public, anon;
grant execute on function private.care_tech_job(text, uuid) to authenticated;

-- 4. What the technician app calls --------------------------------------------

-- Name and company branding for the technician's header.
create or replace function public.care_tech_me()
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me public.technicians; result jsonb;
begin
  select * into me from private.care_my_technician();
  if me.id is null then return null; end if;
  update public.technicians set last_sign_in_at = now() where id = me.id
    and (last_sign_in_at is null or last_sign_in_at < now() - interval '10 minutes');
  select jsonb_build_object(
    'technician_id', me.id,
    'full_name', me.full_name,
    'organization', jsonb_build_object(
      'id', o.id, 'name', o.name, 'slug', o.slug, 'program_name', o.program_name,
      'logo_url', o.logo_url, 'primary_color', o.primary_color, 'accent_color', o.accent_color))
  into result
  from public.organizations o where o.id = me.organization_id;
  return result;
end $$;
revoke all on function public.care_tech_me() from public, anon;
grant execute on function public.care_tech_me() to authenticated;

-- The technician's assigned visits and touch-ups between two times, with
-- only what they need on site. No prices, plans or billing.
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
  )
  select coalesce(jsonb_agg(job order by scheduled_start), '[]'::jsonb)
  from (select * from visit_jobs union all select * from touchup_jobs) jobs;
$$;
revoke all on function public.care_tech_jobs(timestamptz, timestamptz) from public, anon;
grant execute on function public.care_tech_jobs(timestamptz, timestamptz) to authenticated;

-- On my way / Start / Complete. Adds the member's portal alert like the admin
-- Today screen does. Completing a job alerts the company. The member's text
-- and email for visits are sent by send-visit-status-email.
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
  else
    update public.touchup_requests set status = p_status, updated_at = now(),
      completed_at = case when p_status = 'completed' then now() else completed_at end
    where id = p_id;
  end if;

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

  if p_status = 'completed' then
    select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) into member_name
    from public.members where id = job.member_id;
    perform private.care_admin_notify(
      job.organization_id, 'tech_job_completed',
      me.full_name || ' completed ' || coalesce(nullif(member_name, ''), 'a member') || '''s ' || lower(job.title),
      case when p_kind = 'visit' then 'Review the checklist and photos, then publish the report.' else null end,
      case when p_kind = 'visit' then 'Visits' else 'Operations' end,
      job.member_id, 'tech_job_completed:' || p_kind || ':' || p_id);
  end if;
  return jsonb_build_object('ok', true, 'status', p_status);
end $$;
revoke all on function public.care_tech_set_status(text, uuid, text) from public, anon;
grant execute on function public.care_tech_set_status(text, uuid, text) to authenticated;

-- Tick or untick one checklist item on an assigned visit.
create or replace function public.care_tech_toggle_service(p_service_id uuid, p_completed boolean)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare visit_id uuid; job record;
begin
  select s.visit_id into visit_id from public.visit_services s where s.id = p_service_id;
  select * into job from private.care_tech_job('visit', visit_id);
  if job.member_id is null then raise exception 'This job is not assigned to you.' using errcode = '42501'; end if;
  if job.status in ('completed','cancelled') then raise exception 'This job is already closed.'; end if;
  update public.visit_services set completed = p_completed where id = p_service_id;
end $$;
revoke all on function public.care_tech_toggle_service(uuid, boolean) from public, anon;
grant execute on function public.care_tech_toggle_service(uuid, boolean) to authenticated;

-- Save the technician's note. On a visit it is the technician note the admin
-- reviews before publishing the report.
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
  else
    update public.touchup_requests set technician_note = nullif(btrim(left(p_note, 4000)), ''), updated_at = now()
    where id = p_id;
  end if;
end $$;
revoke all on function public.care_tech_save_note(text, uuid, text) from public, anon;
grant execute on function public.care_tech_save_note(text, uuid, text) to authenticated;

-- Record a photo the technician just uploaded to storage.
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
  insert into public.photos (member_id, property_id, visit_id, touchup_id, storage_path, caption, category, stage)
  values (job.member_id, job.property_id,
    case when p_kind = 'visit' then p_id end,
    case when p_kind = 'touchup' then p_id end,
    p_storage_path, left(coalesce(nullif(btrim(p_caption), ''), initcap(p_stage) || ' service photo'), 300),
    case when p_kind = 'visit' then 'Service visit' else 'Touch-up' end,
    case when p_stage in ('before','after','other') then p_stage else 'other' end)
  returning id into new_id;
  return new_id;
end $$;
revoke all on function public.care_tech_add_photo(text, uuid, text, text, text) from public, anon;
grant execute on function public.care_tech_add_photo(text, uuid, text, text, text) to authenticated;

-- Flag a problem on a job: the company gets a bell alert (and email/text by
-- their notification settings).
create or replace function public.care_tech_flag_problem(p_kind text, p_id uuid, p_message text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare job record; me public.technicians; member_name text;
begin
  select * into me from private.care_my_technician();
  select * into job from private.care_tech_job(p_kind, p_id);
  if job.member_id is null then raise exception 'This job is not assigned to you.' using errcode = '42501'; end if;
  if coalesce(btrim(p_message), '') = '' then raise exception 'Describe the problem first.'; end if;
  select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) into member_name
  from public.members where id = job.member_id;
  perform private.care_admin_notify(
    job.organization_id, 'tech_problem',
    me.full_name || ' flagged a problem at ' || coalesce(nullif(member_name, ''), 'a member') || '''s ' || lower(job.title),
    left(btrim(p_message), 500), 'Today', job.member_id, null);
end $$;
revoke all on function public.care_tech_flag_problem(text, uuid, text) from public, anon;
grant execute on function public.care_tech_flag_problem(text, uuid, text) to authenticated;

-- "Can't make it": ask the office to move a job. Nothing changes for the
-- member until an admin approves it in Schedule > Needs attention.
create or replace function public.care_tech_request_reschedule(p_kind text, p_id uuid, p_suggested_day date, p_reason text)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare job record; me public.technicians; member_name text; new_id uuid;
begin
  select * into me from private.care_my_technician();
  select * into job from private.care_tech_job(p_kind, p_id);
  if job.member_id is null then raise exception 'This job is not assigned to you.' using errcode = '42501'; end if;
  if job.status in ('in_progress','completed','cancelled','declined') then
    raise exception 'This job can''t be moved now.';
  end if;
  if p_suggested_day is not null and p_suggested_day < (now() at time zone 'America/New_York')::date then
    raise exception 'Pick a day from today on.';
  end if;
  update public.schedule_change_requests set status = 'withdrawn', resolved_at = now()
  where kind = p_kind and target_id = p_id and status = 'pending';
  insert into public.schedule_change_requests
    (organization_id, kind, target_id, member_id, technician_id, technician_name, current_start, suggested_day, reason)
  values (job.organization_id, p_kind, p_id, job.member_id, me.id, me.full_name, job.scheduled_start,
    p_suggested_day, nullif(btrim(left(p_reason, 1000)), ''))
  returning id into new_id;
  select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) into member_name
  from public.members where id = job.member_id;
  perform private.care_admin_notify(
    job.organization_id, 'tech_reschedule_request',
    me.full_name || ' can''t make ' || coalesce(nullif(member_name, ''), 'a member') || '''s ' || lower(job.title),
    concat_ws(' ',
      case when p_suggested_day is not null then 'Suggests ' || to_char(p_suggested_day, 'Dy Mon DD') || '.' end,
      'Reason: ' || nullif(rtrim(btrim(p_reason), '.'), '') || '.',
      'Approve or change it in Schedule > Needs attention.'),
    'Schedule', job.member_id, 'tech_reschedule_request:' || new_id);
  return new_id;
end $$;
revoke all on function public.care_tech_request_reschedule(text, uuid, date, text) from public, anon;
grant execute on function public.care_tech_request_reschedule(text, uuid, date, text) to authenticated;

-- Renaming a technician keeps their upcoming jobs assigned to them.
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
end $$;
revoke all on function public.care_rename_technician(uuid, text) from public, anon;
grant execute on function public.care_rename_technician(uuid, text) to authenticated;

-- 5. Photo uploads from the technician app --------------------------------------
-- Path is <member_id>/<visit or touch-up id>/<file>, the same as admin uploads.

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
  return job.member_id is not null and job.member_id::text = parts[1];
end $$;
revoke all on function private.care_tech_can_upload(text) from public, anon;
grant execute on function private.care_tech_can_upload(text) to authenticated;

drop policy if exists care_photos_technician_insert on storage.objects;
create policy care_photos_technician_insert
  on storage.objects for insert to authenticated
  with check (bucket_id = 'care-photos' and private.care_tech_can_upload(name));

commit;
