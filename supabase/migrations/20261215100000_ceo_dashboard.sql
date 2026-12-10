-- CEO dashboard: goals, each admin's choice of dashboard cards, and a log of
-- member status changes (so the dashboard can count cancellations by date).
--
--   * business_goals: company-wide targets ("60 active members by Mar 31").
--   * business_dashboard_layouts: which cards each admin has turned on.
--   * member_status_history: one row every time a member's status changes.
--     Cancellations before this file runs are not dated, so churn counts
--     start from the day it is run.
--
-- Safe to run more than once.

begin;

-- 1. Goals --------------------------------------------------------------------

create table if not exists public.business_goals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  metric text not null,
  target numeric(12,2) not null check (target >= 0),
  start_value numeric(12,2),
  starts_on date not null default current_date,
  ends_on date not null,
  note text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (ends_on >= starts_on)
);
alter table public.business_goals add column if not exists start_value numeric(12,2);
create index if not exists business_goals_org_idx
  on public.business_goals (organization_id, ends_on desc);

alter table public.business_goals enable row level security;

drop policy if exists business_goals_staff_read on public.business_goals;
create policy business_goals_staff_read on public.business_goals
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
drop policy if exists business_goals_admin_write on public.business_goals;
create policy business_goals_admin_write on public.business_goals
  for all to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin'])
    or private.is_platform_owner()
  );
grant select, insert, update, delete on public.business_goals to authenticated;

-- 2. Each admin's dashboard cards -----------------------------------------------

create table if not exists public.business_dashboard_layouts (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  cards text[] not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (organization_id, auth_user_id)
);

alter table public.business_dashboard_layouts enable row level security;

drop policy if exists business_dashboard_layouts_own on public.business_dashboard_layouts;
create policy business_dashboard_layouts_own on public.business_dashboard_layouts
  for all to authenticated
  using (
    auth_user_id = (select auth.uid())
    and (
      private.has_organization_role(organization_id, array['owner','admin','staff'])
      or private.is_platform_owner()
    )
  )
  with check (
    auth_user_id = (select auth.uid())
    and (
      private.has_organization_role(organization_id, array['owner','admin','staff'])
      or private.is_platform_owner()
    )
  );
grant select, insert, update, delete on public.business_dashboard_layouts to authenticated;

-- 3. Member status history (for churn) ------------------------------------------

create table if not exists public.member_status_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  old_status text,
  new_status text,
  changed_at timestamptz not null default now()
);
create index if not exists member_status_history_org_idx
  on public.member_status_history (organization_id, changed_at desc);

alter table public.member_status_history enable row level security;

drop policy if exists member_status_history_staff_read on public.member_status_history;
create policy member_status_history_staff_read on public.member_status_history
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
grant select on public.member_status_history to authenticated;

create or replace function private.care_log_member_status()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.status is distinct from old.status and new.organization_id is not null then
    insert into public.member_status_history (organization_id, member_id, old_status, new_status)
    values (new.organization_id, new.id, old.status, new.status);
  end if;
  return new;
exception when others then
  -- Never block the member update itself.
  raise warning 'care_log_member_status: %', sqlerrm;
  return new;
end $$;

drop trigger if exists care_log_member_status on public.members;
create trigger care_log_member_status
  after update of status on public.members
  for each row execute function private.care_log_member_status();

commit;
