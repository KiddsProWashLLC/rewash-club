-- Bug sweep fixes (Dec 2026).
--
--   1. Member portal "Pause my plan", "Cancel my plan" and "Talk to someone
--      first" always failed with 'record "v" is not assigned yet': the alert
--      text read the visit record even when no visit was picked.
--   2. A declined estimate now moves the lead to Lost even when the lead was
--      linked to a customer who already had an estimate (same rule approve
--      already used).
--   3. Members can no longer write their own text/deals consent rows
--      directly (that let someone undo a STOP). The portal only changes them
--      through care_member_set_marketing and the agreement RPC, which run as
--      the database owner and are unaffected.
--   4. Members can no longer change their own account status (a cancelled or
--      paused member could switch themselves back to active).
--   5. An extra service address can't be removed while an open job or an
--      unanswered estimate uses it (removing it blanked their address).
--
-- Safe to run more than once.

begin;

-- 1. Plan requests from the member portal ------------------------------------------

-- p_member_id: the portal's customer record, for a person who is a customer
-- of two companies with one email (the login alone can't say which).
drop function if exists public.care_member_plan_request(text, uuid, integer, text, text, text);
create or replace function public.care_member_plan_request(
  p_kind text,
  p_visit_id uuid default null,
  p_pause_months integer default null,
  p_reason text default null,
  p_note text default null,
  p_preferred_dates text default null,
  p_member_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  m record;
  v_visit_id uuid;
  v_visit_title text;
  v_visit_start timestamptz;
  new_id uuid;
  who text;
  title text;
  body text;
begin
  select id, organization_id, first_name, last_name into m
  from public.members
  where auth_user_id = (select auth.uid())
    and (p_member_id is null or id = p_member_id)
  order by created_at
  limit 1;
  if m.id is null then
    raise exception 'Only members can send this request.' using errcode = '42501';
  end if;
  if p_kind not in ('reschedule', 'skip', 'pause', 'cancel') then
    raise exception 'Unknown request.' using errcode = '22023';
  end if;
  if p_visit_id is not null then
    select id, title, scheduled_start into v_visit_id, v_visit_title, v_visit_start
    from public.visits
    where id = p_visit_id and member_id = m.id;
    if v_visit_id is null then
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
    m.organization_id, m.id, p_kind, v_visit_id,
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
    case when v_visit_id is not null then coalesce(v_visit_title, 'Visit') ||
      coalesce(' on ' || to_char(v_visit_start at time zone coalesce((select nullif(to_jsonb(o) ->> 'time_zone', '') from public.organizations o where o.id = m.organization_id), 'America/New_York'), 'Mon DD'), '') end,
    case when p_kind = 'pause' then greatest(1, least(6, coalesce(p_pause_months, 1))) || ' month(s)' end,
    nullif(trim(p_preferred_dates), ''),
    nullif(trim(p_reason), ''),
    nullif(trim(p_note), ''));
  perform private.care_admin_notify(
    m.organization_id, 'member_plan_request', title, nullif(body, ''), 'Members', m.id, 'plan_request:' || new_id);
  return new_id;
end $$;
revoke all on function public.care_member_plan_request(text, uuid, integer, text, text, text, uuid) from public, anon;
grant execute on function public.care_member_plan_request(text, uuid, integer, text, text, text, uuid) to authenticated;

-- 2. Lead stage follows a declined estimate ----------------------------------------

create or replace function private.care_lead_follow_estimate()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.leads
      set estimate_id = new.id, status = 'quoted'
      where member_id = new.member_id and organization_id = new.organization_id
        and estimate_id is null and status in ('new','contacted');
  elsif new.status is distinct from old.status then
    if new.status = 'approved' then
      update public.leads set status = 'won'
        where status <> 'won' and organization_id = new.organization_id
          and (estimate_id = new.id or (member_id = new.member_id and status in ('new','contacted','quoted')));
    elsif new.status = 'declined' then
      update public.leads
        set status = 'lost', lost_reason = coalesce(lost_reason, nullif(trim(new.decline_reason), ''), 'Declined the estimate')
        where status not in ('won','lost') and organization_id = new.organization_id
          and (estimate_id = new.id
               or (member_id = new.member_id and estimate_id is null and status in ('new','contacted','quoted')));
    end if;
  end if;
  return new;
exception when others then
  raise warning 'lead stage not updated: %', sqlerrm;
  return new;
end $$;

-- 3. Consent rows: members read only ------------------------------------------------

drop policy if exists communication_preferences_member_insert on public.customer_communication_preferences;
drop policy if exists communication_preferences_member_update on public.customer_communication_preferences;

-- 4. Members can't change their own status ------------------------------------------

create or replace function private.care_member_self_edit_only()
returns trigger language plpgsql set search_path = '' as $$
declare v public.members; me uuid := (select auth.uid());
begin
  if me is null or current_user not in ('authenticated', 'anon') then return new; end if;
  if not (old.auth_user_id = me or (old.auth_user_id is null and new.auth_user_id = me)) then return new; end if;
  if private.has_organization_role(old.organization_id, array['owner','admin','staff']) then return new; end if;
  v := new; new := old;
  new.first_name := v.first_name; new.last_name := v.last_name; new.phone := v.phone;
  new.birth_month := v.birth_month; new.notification_email := v.notification_email;
  new.onboarding_complete := v.onboarding_complete; new.updated_at := v.updated_at;
  -- Linking their login on first sign-in is the only other change allowed.
  if old.auth_user_id is null then new.auth_user_id := v.auth_user_id; end if;
  return new;
end $$;
revoke all on function private.care_member_self_edit_only() from public, anon, authenticated;

-- 5. Removing an address that open work still uses ----------------------------------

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
  if exists (select 1 from public.jobs where property_id = p_property_id and status not in ('completed','cancelled'))
     or exists (select 1 from public.estimates where property_id = p_property_id and status in ('draft','sent','viewed')) then
    raise exception 'An open job or estimate is for this address. Finish, cancel or move it first.';
  end if;
  delete from public.properties where id = p_property_id;
end;
$$;

commit;

notify pgrst, 'reload schema';
