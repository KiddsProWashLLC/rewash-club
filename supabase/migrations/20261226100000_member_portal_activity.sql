-- Member portal usage.
--
-- Supabase only remembers a member's last *sign-in*, and members stay signed
-- in for weeks, so that date says little about whether they use the portal.
-- This records each time a member actually has the portal open:
--   * one row per portal session ("visit"). A new session starts when the
--     member opens the portal after 30 minutes away.
--   * while the portal is on screen the app checks in every few minutes, so a
--     session has a start, a last-seen time and the pages they looked at.
--
-- Only the member themselves can add to it, through care_member_portal_ping:
-- staff previewing a portal, admins and technicians are never counted.
-- Owners, admins and staff of the company can read their members' rows.
-- Platform owners can read every company's.
--
-- Safe to run more than once.

begin;

create table if not exists public.member_portal_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  page_views integer not null default 1,
  pages text[] not null default '{}',
  source text not null default 'web' check (source in ('web', 'app'))
);
create index if not exists member_portal_sessions_member_idx
  on public.member_portal_sessions (member_id, last_seen_at desc);
create index if not exists member_portal_sessions_org_idx
  on public.member_portal_sessions (organization_id, started_at desc);

alter table public.member_portal_sessions enable row level security;

drop policy if exists member_portal_sessions_staff_read on public.member_portal_sessions;
create policy member_portal_sessions_staff_read on public.member_portal_sessions
  for select to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
-- No insert/update/delete rules: rows are written only by the function below.
grant select on public.member_portal_sessions to authenticated;

-- The member's portal checks in. Starts a new session after 30 minutes away,
-- otherwise extends the current one. Returns nothing; does nothing for anyone
-- who isn't the member (staff previews, admins, technicians).
create or replace function public.care_member_portal_ping(
  p_member_id uuid,
  p_page text default null,
  p_source text default 'web'
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_session uuid;
  v_page text := nullif(left(btrim(coalesce(p_page, '')), 40), '');
  v_source text := case when p_source = 'app' then 'app' else 'web' end;
begin
  select m.organization_id into v_org
    from public.members m
   where m.id = p_member_id
     and m.auth_user_id = (select auth.uid());
  if v_org is null then
    return;
  end if;

  select s.id into v_session
    from public.member_portal_sessions s
   where s.member_id = p_member_id
     and s.last_seen_at > now() - interval '30 minutes'
   order by s.last_seen_at desc
   limit 1
   for update;

  if v_session is null then
    insert into public.member_portal_sessions (organization_id, member_id, pages, source)
    values (v_org, p_member_id, case when v_page is null then '{}' else array[v_page] end, v_source);
  else
    update public.member_portal_sessions s
       set last_seen_at = now(),
           page_views = s.page_views + case when v_page is null then 0 else 1 end,
           pages = case
             when v_page is null or v_page = any(s.pages) or cardinality(s.pages) >= 20 then s.pages
             else s.pages || v_page
           end
     where s.id = v_session;
  end if;
end;
$$;
revoke all on function public.care_member_portal_ping(uuid, text, text) from public;
grant execute on function public.care_member_portal_ping(uuid, text, text) to authenticated;

-- One row per member of a company: whether their login is set up, their last
-- sign-in, and how often they've opened the portal. For owners, admins and
-- staff of that company (and platform owners).
create or replace function public.care_member_portal_usage(p_organization_id uuid)
returns table (
  member_id uuid,
  login_ready boolean,
  last_sign_in_at timestamptz,
  first_open_at timestamptz,
  last_open_at timestamptz,
  opens_30d integer,
  opens_90d integer,
  opens_total integer,
  minutes_30d integer,
  app_opens_30d integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (
    private.has_organization_role(p_organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  ) then
    raise exception 'Not allowed';
  end if;

  return query
  select
    m.id,
    (m.auth_user_id is not null and u.id is not null and (u.last_sign_in_at is not null or u.encrypted_password is not null and u.encrypted_password <> '')),
    u.last_sign_in_at,
    min(s.started_at),
    max(s.last_seen_at),
    (count(s.id) filter (where s.started_at > now() - interval '30 days'))::integer,
    (count(s.id) filter (where s.started_at > now() - interval '90 days'))::integer,
    count(s.id)::integer,
    coalesce(round(sum(extract(epoch from (s.last_seen_at - s.started_at)) / 60)
      filter (where s.started_at > now() - interval '30 days')), 0)::integer,
    (count(s.id) filter (where s.started_at > now() - interval '30 days' and s.source = 'app'))::integer
  from public.members m
  left join auth.users u on u.id = m.auth_user_id
  left join public.member_portal_sessions s on s.member_id = m.id
  where m.organization_id = p_organization_id
  group by m.id, m.auth_user_id, u.id, u.last_sign_in_at, u.encrypted_password;
end;
$$;
revoke all on function public.care_member_portal_usage(uuid) from public;
grant execute on function public.care_member_portal_usage(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
