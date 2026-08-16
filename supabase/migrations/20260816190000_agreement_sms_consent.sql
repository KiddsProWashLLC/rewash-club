create or replace function public.care_accept_agreement_with_sms(
  p_agreement_id uuid,
  p_name text,
  p_sms_opt_in boolean default false,
  p_mobile_phone text default null
)
returns public.service_agreements
language plpgsql
security invoker
set search_path = public
as $$
declare
  v public.service_agreements;
  v_property_id uuid;
  v_organization_id uuid;
  v_phone text;
begin
  if length(trim(coalesce(p_name, ''))) < 2 then
    raise exception 'Please enter your full name.';
  end if;
  if coalesce(p_sms_opt_in, false) then
    v_phone := regexp_replace(coalesce(p_mobile_phone, ''), '[^0-9]', '', 'g');
    if length(v_phone) = 10 then v_phone := '+1' || v_phone;
    elsif length(v_phone) = 11 and left(v_phone, 1) = '1' then v_phone := '+' || v_phone;
    else raise exception 'Enter a valid 10-digit US mobile number.';
    end if;
  end if;

  update public.service_agreements a
     set status = 'accepted', accepted_by_name = trim(p_name),
         acknowledged_terms = true, accepted_at = now(), updated_at = now()
   where a.id = p_agreement_id and a.status in ('sent', 'viewed')
     and a.member_id in (select id from public.members where auth_user_id = (select auth.uid()))
  returning * into v;
  if v.id is null then raise exception 'Agreement is not available for acceptance.'; end if;

  select organization_id into v_organization_id from public.members where id = v.member_id;
  update public.members
     set status = case when status = 'invited' then 'active' else status end,
         onboarding_complete = true,
         phone = case when coalesce(p_sms_opt_in, false) then v_phone else phone end,
         updated_at = now()
   where id = v.member_id;
  update public.memberships set status = 'active', started_on = coalesce(started_on, current_date)
   where member_id = v.member_id;

  if coalesce(p_sms_opt_in, false) then
    insert into public.customer_communication_preferences(
      member_id, organization_id, normalized_phone, sms_consent_status,
      consent_source, consent_note, consent_captured_at, opted_out_at, updated_at
    ) values (
      v.member_id, v_organization_id, v_phone, 'opted_in', 'member_agreement_web_form',
      'Optional unchecked SMS consent box accepted with service agreement ' || v.id::text || '.',
      now(), null, now()
    ) on conflict (member_id) do update set
      organization_id = excluded.organization_id,
      normalized_phone = excluded.normalized_phone,
      sms_consent_status = 'opted_in',
      consent_source = excluded.consent_source,
      consent_note = excluded.consent_note,
      consent_captured_at = excluded.consent_captured_at,
      opted_out_at = null,
      updated_at = now();
  end if;

  select id into v_property_id from public.properties
   where member_id = v.member_id and is_primary order by created_at limit 1;
  if v_property_id is not null then
    perform public.care_ensure_quarterly_visits(v.member_id, v_property_id);
  end if;
  insert into public.service_agreement_events(agreement_id, event_type, actor_type, note)
  values(v.id, 'accepted', 'member', case when coalesce(p_sms_opt_in, false)
    then 'Agreement accepted and membership activated. Optional SMS consent recorded.'
    else 'Agreement accepted and membership activated. SMS consent was not selected.' end);
  return v;
end
$$;

drop policy if exists communication_preferences_member_select on public.customer_communication_preferences;
create policy communication_preferences_member_select
on public.customer_communication_preferences for select to authenticated
using (member_id in (select id from public.members where auth_user_id = (select auth.uid())));

drop policy if exists communication_preferences_member_insert on public.customer_communication_preferences;
create policy communication_preferences_member_insert
on public.customer_communication_preferences for insert to authenticated
with check (
  member_id in (select id from public.members where auth_user_id = (select auth.uid()))
  and organization_id = (select organization_id from public.members where id = member_id)
);

drop policy if exists communication_preferences_member_update on public.customer_communication_preferences;
create policy communication_preferences_member_update
on public.customer_communication_preferences for update to authenticated
using (member_id in (select id from public.members where auth_user_id = (select auth.uid())))
with check (
  member_id in (select id from public.members where auth_user_id = (select auth.uid()))
  and organization_id = (select organization_id from public.members where id = member_id)
);

revoke all on function public.care_accept_agreement_with_sms(uuid, text, boolean, text) from public, anon;
grant execute on function public.care_accept_agreement_with_sms(uuid, text, boolean, text) to authenticated;
