-- CRM basics:
--   1. Archive instead of delete: archived_at on members, estimates, jobs,
--      invoices and leads. Archived rows leave the lists and search but keep
--      all their history; Restore clears the date.
--   2. Tasks and reminders (crm_tasks): a to-do with a due date, optionally
--      about a customer or a lead and assigned to someone on the team.
--   3. Files on a customer (customer_files + private storage bucket
--      customer-files): PDFs, contracts, photos that aren't from a visit.
--   4. Merge duplicates: care_admin_merge_members(keep, drop) moves everything
--      that points at the duplicate onto the record you keep, then removes the
--      duplicate.
-- Staff-only. Safe to run more than once.

begin;

-- 1. Archive --------------------------------------------------------------------

alter table public.members   add column if not exists archived_at timestamptz;
alter table public.estimates add column if not exists archived_at timestamptz;
alter table public.jobs      add column if not exists archived_at timestamptz;
alter table public.invoices  add column if not exists archived_at timestamptz;
alter table public.leads     add column if not exists archived_at timestamptz;

create index if not exists members_org_archived_idx   on public.members   (organization_id) where archived_at is not null;
create index if not exists estimates_org_archived_idx on public.estimates (organization_id) where archived_at is not null;
create index if not exists jobs_org_archived_idx      on public.jobs      (organization_id) where archived_at is not null;
create index if not exists invoices_org_archived_idx  on public.invoices  (organization_id) where archived_at is not null;
create index if not exists leads_org_archived_idx     on public.leads     (organization_id) where archived_at is not null;

-- Only staff archive. A customer editing their own portal profile can't
-- archive themselves (their edits are already limited to a few fields by
-- zz_member_self_edit_only, which resets every other column).

-- 2. Tasks ----------------------------------------------------------------------

create table if not exists public.crm_tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 300),
  notes text,
  due_on date,
  due_time time,
  member_id uuid references public.members(id) on delete cascade,
  lead_id uuid references public.leads(id) on delete cascade,
  assigned_to uuid references auth.users(id) on delete set null,
  assigned_name text,
  done_at timestamptz,
  done_by_name text,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists crm_tasks_org_open_idx on public.crm_tasks (organization_id, due_on) where done_at is null;
create index if not exists crm_tasks_member_idx on public.crm_tasks (member_id) where member_id is not null;
create index if not exists crm_tasks_lead_idx on public.crm_tasks (lead_id) where lead_id is not null;
create index if not exists crm_tasks_assigned_idx on public.crm_tasks (assigned_to) where done_at is null;

-- A task's customer or lead must belong to the task's company.
create or replace function private.care_task_same_company()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.member_id is not null and not exists (select 1 from public.members m where m.id = new.member_id and m.organization_id = new.organization_id) then
    raise exception 'That customer belongs to another company.' using errcode = '42501';
  end if;
  if new.lead_id is not null and not exists (select 1 from public.leads l where l.id = new.lead_id and l.organization_id = new.organization_id) then
    raise exception 'That lead belongs to another company.' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists crm_tasks_same_company on public.crm_tasks;
create trigger crm_tasks_same_company before insert or update on public.crm_tasks
  for each row execute function private.care_task_same_company();

alter table public.crm_tasks enable row level security;
drop policy if exists crm_tasks_staff on public.crm_tasks;
create policy crm_tasks_staff on public.crm_tasks
  for all to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner())
  with check (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());
-- Whoever a task is assigned to (a technician, say) can see it and tick it off.
drop policy if exists crm_tasks_assignee_read on public.crm_tasks;
create policy crm_tasks_assignee_read on public.crm_tasks
  for select to authenticated using (assigned_to = (select auth.uid()));
drop policy if exists crm_tasks_assignee_done on public.crm_tasks;
create policy crm_tasks_assignee_done on public.crm_tasks
  for update to authenticated using (assigned_to = (select auth.uid())) with check (assigned_to = (select auth.uid()));
revoke all on public.crm_tasks from anon;
grant select, insert, update, delete on public.crm_tasks to authenticated;

-- 3. Files on a customer --------------------------------------------------------

create table if not exists public.customer_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 200),
  storage_path text not null unique,
  size_bytes bigint,
  mime_type text,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists customer_files_member_idx on public.customer_files (member_id, created_at desc);

drop trigger if exists customer_files_same_company on public.customer_files;
create or replace function private.care_file_same_company()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.members m where m.id = new.member_id and m.organization_id = new.organization_id) then
    raise exception 'That customer belongs to another company.' using errcode = '42501';
  end if;
  -- Files live in a folder named after the customer.
  if split_part(new.storage_path, '/', 1) <> new.member_id::text then
    raise exception 'File path must start with the customer id.' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger customer_files_same_company before insert or update on public.customer_files
  for each row execute function private.care_file_same_company();

alter table public.customer_files enable row level security;
drop policy if exists customer_files_staff on public.customer_files;
create policy customer_files_staff on public.customer_files
  for all to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner())
  with check (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());
revoke all on public.customer_files from anon;
grant select, insert, update, delete on public.customer_files to authenticated;

-- Private bucket, 25 MB a file. Paths are <member id>/<time>-<file name>.
insert into storage.buckets (id, name, public, file_size_limit)
values ('customer-files', 'customer-files', false, 26214400)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists customer_files_staff_objects on storage.objects;
create policy customer_files_staff_objects
  on storage.objects for all to authenticated
  using (
    bucket_id = 'customer-files'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.care_staff_can_member(((storage.foldername(name))[1])::uuid)
      else false
    end
  )
  with check (
    bucket_id = 'customer-files'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.care_staff_can_member(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

-- 4. Merge duplicates -----------------------------------------------------------

-- Moves everything that points at p_drop (visits, plans, estimates, jobs,
-- invoices, payments, texts, notes, photos, files, tasks, addresses...) onto
-- p_keep, fills blanks on p_keep from p_drop, adds a note, then deletes
-- p_drop. Finds the links itself from the database's foreign keys, so tables
-- added later are moved too. One-per-customer rows (like the profile) keep
-- p_keep's row; tags are combined first.
create or replace function public.care_admin_merge_members(p_keep uuid, p_drop uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  k public.members;
  d public.members;
  fk record;
  r record;
  n bigint;
  moved bigint := 0;
  dropped bigint := 0;
  d_name text;
  me text;
begin
  if p_keep is null or p_drop is null or p_keep = p_drop then
    raise exception 'Pick two different records to merge.';
  end if;
  select * into k from public.members where id = p_keep for update;
  select * into d from public.members where id = p_drop for update;
  if k.id is null or d.id is null then
    raise exception 'One of those records no longer exists.';
  end if;
  if k.organization_id <> d.organization_id then
    raise exception 'Those records belong to different companies.' using errcode = '42501';
  end if;
  if not (private.has_organization_role(k.organization_id, array['owner','admin']) or private.is_platform_owner()) then
    raise exception 'Only an owner or admin can merge customers.' using errcode = '42501';
  end if;
  if k.auth_user_id is not null and d.auth_user_id is not null and k.auth_user_id <> d.auth_user_id then
    raise exception 'Both records have their own portal login. Keep the one they sign in with, and remove the other login first.';
  end if;
  if exists (select 1 from public.memberships where member_id = p_keep and status = 'active')
     and exists (select 1 from public.memberships where member_id = p_drop and status = 'active') then
    raise exception 'Both records are on an active plan. Cancel the extra plan first, then merge.';
  end if;

  d_name := nullif(btrim(coalesce(d.first_name, '') || ' ' || coalesce(d.last_name, '')), '');

  -- Profile: combine tags and fill blanks before the duplicate's row goes.
  update public.customer_profiles kp set
    tags = (select coalesce(array_agg(distinct t order by t), '{}') from unnest(kp.tags || dp.tags) t),
    company_name = coalesce(kp.company_name, dp.company_name),
    lead_source = coalesce(kp.lead_source, dp.lead_source),
    preferred_contact = coalesce(kp.preferred_contact, dp.preferred_contact),
    contacts = case when jsonb_array_length(kp.contacts) = 0 then dp.contacts else kp.contacts || dp.contacts end
  from public.customer_profiles dp
  where kp.member_id = p_keep and dp.member_id = p_drop;

  -- The duplicate's addresses join as extra (not primary) addresses.
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'properties' and column_name = 'is_primary')
     and exists (select 1 from public.properties where member_id = p_keep) then
    execute 'update public.properties set is_primary = false where member_id = $1' using p_drop;
  end if;

  -- Every single-column foreign key that points at members(id).
  for fk in
    select c.conrelid::regclass as tbl, a.attname as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f'
      and c.confrelid = 'public.members'::regclass
      and array_length(c.conkey, 1) = 1
      and c.conrelid <> 'public.members'::regclass
  loop
    begin
      execute format('update %s set %I = $1 where %I = $2', fk.tbl, fk.col, fk.col) using p_keep, p_drop;
      get diagnostics n = row_count;
      moved := moved + n;
    exception when unique_violation then
      -- One-per-customer data: move what fits, drop the duplicate's copy of the rest.
      for r in execute format('select ctid from %s where %I = $1', fk.tbl, fk.col) using p_drop loop
        begin
          execute format('update %s set %I = $1 where ctid = $2', fk.tbl, fk.col) using p_keep, r.ctid;
          moved := moved + 1;
        exception when unique_violation then
          execute format('delete from %s where ctid = $1', fk.tbl) using r.ctid;
          dropped := dropped + 1;
        end;
      end loop;
    end;
  end loop;

  delete from public.members where id = p_drop;

  -- Fill blanks on the record we keep (after the duplicate is gone, so
  -- unique fields like the login or member number can move over).
  update public.members set
    phone = coalesce(nullif(btrim(phone), ''), d.phone),
    auth_user_id = coalesce(auth_user_id, d.auth_user_id),
    birth_month = coalesce(birth_month, d.birth_month),
    member_number = coalesce(member_number, d.member_number),
    customer_type = case when customer_type = 'one_time' and d.customer_type <> 'one_time' then d.customer_type else customer_type end,
    status = case when customer_type = 'one_time' and d.customer_type <> 'one_time' then d.status else status end,
    archived_at = case when d.archived_at is null then null else archived_at end
  where id = p_keep;

  select coalesce(
    nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), ''),
    u.email
  ) into me from auth.users u where u.id = auth.uid();
  insert into public.customer_notes (organization_id, member_id, body, created_by_name)
  values (k.organization_id, p_keep,
          format('Merged %s (%s) into this record.', coalesce(d_name, 'a duplicate'), coalesce(nullif(d.email, ''), nullif(d.phone, ''), 'no contact info')),
          me);

  return jsonb_build_object('kept', p_keep, 'moved', moved, 'dropped', dropped);
end $$;
revoke all on function public.care_admin_merge_members(uuid, uuid) from public, anon;
grant execute on function public.care_admin_merge_members(uuid, uuid) to authenticated;

commit;
