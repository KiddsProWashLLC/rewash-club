-- Member portal engagement (Dec 2026).
--
-- 1. member_plan_requests: a member asks, from the portal, to move a visit,
--    skip one, pause the plan, or cancel. These are requests, not automatic
--    changes: the company sees them in the bell (and by email/text, like other
--    alerts) and on the member's page, and marks them done.
--    Members create them only through care_member_plan_request(), which
--    checks the visit is theirs and limits how many they can send.
-- 2. care_member_price_list(): the company's one-time prices, so the portal
--    can show members what their visits would have cost without the plan.
begin;

create table if not exists public.member_plan_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  kind text not null check (kind in ('reschedule', 'skip', 'pause', 'cancel')),
  visit_id uuid references public.visits(id) on delete set null,
  pause_months integer check (pause_months between 1 and 6),
  reason text,
  note text,
  preferred_dates text,
  status text not null default 'open' check (status in ('open', 'done', 'declined', 'withdrawn')),
  staff_note text,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists member_plan_requests_org_idx
  on public.member_plan_requests (organization_id, status, created_at desc);
create index if not exists member_plan_requests_member_idx
  on public.member_plan_requests (member_id, created_at desc);

alter table public.member_plan_requests enable row level security;

drop policy if exists member_plan_requests_read on public.member_plan_requests;
create policy member_plan_requests_read on public.member_plan_requests
  for select to authenticated
  using (
    exists (
      select 1 from public.members m
      where m.id = member_plan_requests.member_id
        and m.auth_user_id = (select auth.uid())
    )
    or public.can_manage_member(member_id)
  );

drop policy if exists member_plan_requests_staff_update on public.member_plan_requests;
create policy member_plan_requests_staff_update on public.member_plan_requests
  for update to authenticated
  using (public.can_manage_member(member_id))
  with check (public.can_manage_member(member_id));

grant select, update on public.member_plan_requests to authenticated;

create or replace function public.care_member_plan_request(
  p_kind text,
  p_visit_id uuid default null,
  p_pause_months integer default null,
  p_reason text default null,
  p_note text default null,
  p_preferred_dates text default null
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  m record;
  v record;
  new_id uuid;
  who text;
  title text;
  body text;
begin
  select id, organization_id, first_name, last_name into m
  from public.members
  where auth_user_id = (select auth.uid())
  limit 1;
  if m.id is null then
    raise exception 'Only members can send this request.' using errcode = '42501';
  end if;
  if p_kind not in ('reschedule', 'skip', 'pause', 'cancel') then
    raise exception 'Unknown request.' using errcode = '22023';
  end if;
  if p_visit_id is not null then
    select id, title, scheduled_start into v
    from public.visits
    where id = p_visit_id and member_id = m.id;
    if v.id is null then
      raise exception 'That visit is not on your plan.' using errcode = '42501';
    end if;
  end if;
  if (
    select count(*) from public.member_plan_requests
    where member_id = m.id and created_at > now() - interval '1 day'
  ) >= 5 then
    raise exception 'You have sent several requests today. Your team will be in touch.' using errcode = '54000';
  end if;

  insert into public.member_plan_requests
    (organization_id, member_id, kind, visit_id, pause_months, reason, note, preferred_dates)
  values (
    m.organization_id, m.id, p_kind, p_visit_id,
    case when p_kind = 'pause' then greatest(1, least(6, coalesce(p_pause_months, 1))) end,
    left(nullif(trim(p_reason), ''), 200),
    left(nullif(trim(p_note), ''), 1000),
    left(nullif(trim(p_preferred_dates), ''), 300)
  )
  returning id into new_id;

  who := coalesce(nullif(trim(coalesce(m.first_name, '') || ' ' || coalesce(m.last_name, '')), ''), 'A member');
  title := who || case p_kind
    when 'reschedule' then ' asked to move a visit'
    when 'skip' then ' asked to skip a visit'
    when 'pause' then ' asked to pause their plan'
    else ' asked to cancel their plan' end;
  body := concat_ws(' · ',
    case when v.id is not null then coalesce(v.title, 'Visit') ||
      coalesce(' on ' || to_char(v.scheduled_start at time zone 'America/New_York', 'Mon DD'), '') end,
    case when p_kind = 'pause' then greatest(1, least(6, coalesce(p_pause_months, 1))) || ' month(s)' end,
    nullif(trim(p_preferred_dates), ''),
    nullif(trim(p_reason), ''),
    nullif(trim(p_note), ''));
  perform private.care_admin_notify(
    m.organization_id, 'member_plan_request', title, nullif(body, ''), 'Members', m.id, 'plan_request:' || new_id);
  return new_id;
end $$;
revoke all on function public.care_member_plan_request(text, uuid, integer, text, text, text) from public, anon;
grant execute on function public.care_member_plan_request(text, uuid, integer, text, text, text) to authenticated;

-- One-time prices for the member's company (name, unit, price, minimum).
create or replace function public.care_member_price_list(p_member_id uuid)
returns table (name text, unit text, base_price_cents integer, minimum_cents integer)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.name::text, coalesce(c.unit, 'flat')::text, coalesce(c.base_price_cents, 0)::integer, coalesce(c.minimum_cents, 0)::integer
  from public.members m
  join public.organization_service_catalog c on c.organization_id = m.organization_id
  where m.id = p_member_id
    and (m.auth_user_id = (select auth.uid()) or public.can_manage_member(m.id))
    and coalesce(c.active, true);
$$;
revoke all on function public.care_member_price_list(uuid) from public, anon;
grant execute on function public.care_member_price_list(uuid) to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.member_plan_requests;
exception when others then null;
end $$;

commit;
