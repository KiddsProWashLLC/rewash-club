alter table public.service_agreements
  add column if not exists public_token_hash text,
  add column if not exists public_token_expires_at timestamptz,
  add column if not exists public_token_used_at timestamptz;

create unique index if not exists service_agreements_public_token_hash_key
  on public.service_agreements(public_token_hash)
  where public_token_hash is not null;

create or replace function public.care_accept_public_agreement(
  p_agreement_id uuid,
  p_auth_user_id uuid,
  p_name text,
  p_sms_opt_in boolean default false,
  p_mobile_phone text default null
)
returns public.service_agreements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.service_agreements;
  v_member public.members;
  v_property_id uuid;
  v_phone text;
begin
  if current_user not in ('service_role','postgres','supabase_admin') then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'Please enter your full name.'; end if;
  if coalesce(p_sms_opt_in,false) then
    v_phone := regexp_replace(coalesce(p_mobile_phone,''),'[^0-9]','','g');
    if length(v_phone)=10 then v_phone := '+1'||v_phone;
    elsif length(v_phone)=11 and left(v_phone,1)='1' then v_phone := '+'||v_phone;
    else raise exception 'Enter a valid 10-digit US mobile number.'; end if;
  end if;

  update public.service_agreements
     set status='accepted', accepted_by_name=trim(p_name), acknowledged_terms=true,
         accepted_at=now(), updated_at=now(), public_token_used_at=now()
   where id=p_agreement_id and status in ('sent','viewed')
  returning * into v;
  if v.id is null then raise exception 'Agreement is not available for acceptance.'; end if;

  update public.members
     set auth_user_id=p_auth_user_id, status='active', onboarding_complete=true,
         phone=case when coalesce(p_sms_opt_in,false) then v_phone else phone end,
         updated_at=now()
   where id=v.member_id
  returning * into v_member;

  update public.memberships set status='active',started_on=coalesce(started_on,v.starts_on,current_date)
   where member_id=v.member_id;

  if coalesce(p_sms_opt_in,false) then
    insert into public.customer_communication_preferences(member_id,organization_id,normalized_phone,sms_consent_status,consent_source,consent_note,consent_captured_at,opted_out_at,updated_at)
    values(v.member_id,v_member.organization_id,v_phone,'opted_in','public_agreement_web_form','Optional unchecked SMS consent accepted with agreement '||v.id::text||'.',now(),null,now())
    on conflict(member_id) do update set normalized_phone=excluded.normalized_phone,sms_consent_status='opted_in',consent_source=excluded.consent_source,consent_note=excluded.consent_note,consent_captured_at=excluded.consent_captured_at,opted_out_at=null,updated_at=now();
  end if;

  select id into v_property_id from public.properties where member_id=v.member_id and is_primary order by created_at limit 1;
  if v_property_id is not null then perform public.care_create_service_year(v.member_id,v_property_id,1); end if;
  insert into public.service_agreement_events(agreement_id,event_type,actor_type,note)
  values(v.id,'accepted','member','Agreement accepted without portal login; membership activated and password setup initiated.');
  return v;
end $$;

revoke all on function public.care_accept_public_agreement(uuid,uuid,text,boolean,text) from public,anon,authenticated;
grant execute on function public.care_accept_public_agreement(uuid,uuid,text,boolean,text) to service_role;
