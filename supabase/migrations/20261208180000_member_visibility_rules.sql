-- Member visibility rules (spec: "members only see published reports").
--
-- Before this migration the member portal hid unpublished technician notes,
-- unfinished checklists and pre-agreement data only on screen. A member could
-- still read them straight from the database with their own login.
--
-- After it:
--   * Nothing about visits, touch-ups or photos is readable by a member until
--     they have an accepted service agreement.
--   * A member can read a visit row (and its services) directly only once the
--     report is published. Unpublished visits come from care_member_visits(),
--     which blanks the notes and marks every service as not completed.
--   * Photos are readable only when their visit report is published, or their
--     touch-up is published or completed.
--   * Staff policies (*_tenant_staff_all) are not touched.
--
-- Only the member policies below are replaced. Safe to run more than once.

begin;

-- 1. Helper: does this member have an accepted agreement?
--    security definer so it can read service_agreements without RLS recursion.
create or replace function private.member_has_accepted_agreement(target_member_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.service_agreements a
    where a.member_id = target_member_id
      and a.status = 'accepted'
  );
$$;
revoke all on function private.member_has_accepted_agreement(uuid) from public, anon;
grant execute on function private.member_has_accepted_agreement(uuid) to authenticated;

-- 2. Visits: own, accepted agreement, published report.
drop policy if exists visits_own on public.visits;
create policy visits_own on public.visits
  for select to authenticated
  using (
    member_id in (select m.id from public.members m where m.auth_user_id = (select auth.uid()))
    and report_published_at is not null
    and private.member_has_accepted_agreement(member_id)
  );

-- 3. Visit services: only for visits the member can read (published).
drop policy if exists visit_services_own on public.visit_services;
create policy visit_services_own on public.visit_services
  for select to authenticated
  using (
    visit_id in (
      select v.id from public.visits v
      join public.members m on m.id = v.member_id
      where m.auth_user_id = (select auth.uid())
        and v.report_published_at is not null
        and private.member_has_accepted_agreement(m.id)
    )
  );

-- 4. Touch-ups: read and request only with an accepted agreement.
drop policy if exists touchups_own_read on public.touchup_requests;
create policy touchups_own_read on public.touchup_requests
  for select to authenticated
  using (
    member_id in (select m.id from public.members m where m.auth_user_id = (select auth.uid()))
    and private.member_has_accepted_agreement(member_id)
  );

drop policy if exists touchups_own_insert on public.touchup_requests;
create policy touchups_own_insert on public.touchup_requests
  for insert to authenticated
  with check (
    member_id in (select m.id from public.members m where m.auth_user_id = (select auth.uid()))
    and private.member_has_accepted_agreement(member_id)
  );

-- 5. Photos: published visit, or published/completed touch-up.
--    to_jsonb(...)->>'report_published_at' keeps this working whether or not
--    touchup_requests has a report_published_at column.
drop policy if exists photos_own on public.photos;
create policy photos_own on public.photos
  for select to authenticated
  using (
    member_id in (select m.id from public.members m where m.auth_user_id = (select auth.uid()))
    and private.member_has_accepted_agreement(member_id)
    and (
      (visit_id is not null and exists (
        select 1 from public.visits v
        where v.id = photos.visit_id and v.report_published_at is not null
      ))
      or (touchup_id is not null and exists (
        select 1 from public.touchup_requests t
        where t.id = photos.touchup_id
          and (t.status = 'completed' or (to_jsonb(t) ->> 'report_published_at') is not null)
      ))
    )
  );

-- 6. The member's visit list, with unpublished details blanked.
--    Returns the same shape the portal used to get from
--    visits?select=*,visit_services(*), ordered by year and quarter.
create or replace function public.care_member_visits(p_member_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    jsonb_agg(
      (case
        when v.report_published_at is not null then to_jsonb(v)
        else to_jsonb(v) || jsonb_build_object(
          'technician_note', null,
          'recommendation_title', null,
          'recommendation_note', null
        )
      end)
      || jsonb_build_object('visit_services', coalesce((
        select jsonb_agg(
          case
            when v.report_published_at is not null then to_jsonb(s)
            else to_jsonb(s) || jsonb_build_object('completed', false)
          end
        )
        from public.visit_services s
        where s.visit_id = v.id
      ), '[]'::jsonb))
      order by v.service_year, v.quarter
    ),
    '[]'::jsonb
  )
  from public.members m
  join public.visits v on v.member_id = m.id
  where m.id = p_member_id
    -- the member themselves, or their company's staff previewing the portal
    and (m.auth_user_id = (select auth.uid()) or public.can_manage_member(m.id))
    and private.member_has_accepted_agreement(m.id);
$$;
revoke all on function public.care_member_visits(uuid) from public, anon;
grant execute on function public.care_member_visits(uuid) to authenticated;

commit;
