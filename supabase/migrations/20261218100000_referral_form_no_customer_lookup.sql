-- Security: the public referral form said "This email already belongs to a
-- <company> customer", so anyone could check whether an email address is a
-- customer of a company. It now gives the same thanks for every valid email
-- (and still never creates a duplicate referral).
--
-- Safe to run more than once.

begin;

create or replace function public.care_submit_referral(
  p_slug text, p_code text, p_name text, p_email text, p_phone text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org public.organizations%rowtype;
  v_member_id uuid;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name text := trim(coalesce(p_name, ''));
begin
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'Enter your name.';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 254 then
    raise exception 'Enter a valid email address.';
  end if;
  select * into v_org from public.organizations where slug = lower(trim(p_slug));
  if not found then raise exception 'This referral link is not valid.'; end if;
  select id into v_member_id from public.members
    where organization_id = v_org.id and member_number::text = trim(p_code)
    limit 1;
  if v_member_id is null then raise exception 'This referral link is not valid.'; end if;
  if exists (select 1 from public.members
             where organization_id = v_org.id and lower(email) = v_email) then
    -- Same answer as a new referral, so the form can't be used to find out
    -- who is a customer.
    return jsonb_build_object('ok', true, 'company_name', v_org.name);
  end if;
  if exists (select 1 from public.referrals r join public.members m on m.id = r.member_id
             where m.organization_id = v_org.id and lower(r.referred_email) = v_email) then
    return jsonb_build_object('ok', true, 'company_name', v_org.name);
  end if;
  insert into public.referrals (member_id, referred_name, referred_email, referred_phone,
                                status, reward_months, source)
  values (v_member_id, v_name, v_email, nullif(trim(coalesce(p_phone, '')), ''),
          'pending', 1, 'link');
  return jsonb_build_object('ok', true, 'company_name', v_org.name);
end $$;
revoke all on function public.care_submit_referral(text, text, text, text, text) from public;
grant execute on function public.care_submit_referral(text, text, text, text, text) to anon, authenticated;

commit;
