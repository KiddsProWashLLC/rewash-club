-- Referrals end to end: a member's link opens a public form that records a
-- pending referral; staff verify it, which awards one free month exactly once.
alter table public.referrals add column if not exists referred_phone text;
alter table public.referrals add column if not exists source text not null default 'admin';

create index if not exists referrals_referred_email_idx
  on public.referrals (lower(referred_email)) where referred_email is not null;

-- Public: called from /refer/<company-slug>?ref=<member-number> without a login.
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
    raise exception 'This email already belongs to a % customer.', v_org.name;
  end if;
  if exists (select 1 from public.referrals r join public.members m on m.id = r.member_id
             where m.organization_id = v_org.id and lower(r.referred_email) = v_email) then
    raise exception 'This email has already been referred. % will be in touch.', v_org.name;
  end if;
  insert into public.referrals (member_id, referred_name, referred_email, referred_phone,
                                status, reward_months, source)
  values (v_member_id, v_name, v_email, nullif(trim(coalesce(p_phone, '')), ''),
          'pending', 1, 'link');
  return jsonb_build_object('ok', true, 'company_name', v_org.name);
end $$;
revoke all on function public.care_submit_referral(text, text, text, text, text) from public;
grant execute on function public.care_submit_referral(text, text, text, text, text) to anon, authenticated;

-- Staff: verify a referral and add its free month, once.
create or replace function public.care_verify_referral(p_referral_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member_id uuid;
  v_months integer;
  v_membership_id uuid;
begin
  select member_id, coalesce(reward_months, 1) into v_member_id, v_months
    from public.referrals where id = p_referral_id;
  if v_member_id is null then raise exception 'Referral not found.'; end if;
  if not public.can_manage_member(v_member_id) then
    raise exception 'Not allowed.';
  end if;
  update public.referrals set status = 'verified', verified_at = now()
    where id = p_referral_id and status is distinct from 'verified';
  if not found then
    return jsonb_build_object('verified', false, 'reason', 'already_verified');
  end if;
  select id into v_membership_id from public.memberships
    where member_id = v_member_id order by (status = 'active') desc limit 1;
  if v_membership_id is not null then
    update public.memberships
      set referrals_verified = coalesce(referrals_verified, 0) + 1,
          free_months_earned = coalesce(free_months_earned, 0) + v_months
      where id = v_membership_id;
  end if;
  return jsonb_build_object('verified', true, 'free_months', v_months);
end $$;
revoke all on function public.care_verify_referral(uuid) from public;
grant execute on function public.care_verify_referral(uuid) to authenticated;
