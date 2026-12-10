-- Customers can edit only the fields the portal lets them edit.
-- Adds a final check after the existing guards. Server code (edge functions,
-- database functions) and company admins are not affected.

create or replace function private.care_member_self_edit_only()
returns trigger language plpgsql set search_path = '' as $$
declare v public.members;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false) then return new; end if;
  v := new; new := old;
  new.first_name := v.first_name; new.last_name := v.last_name; new.phone := v.phone;
  new.birth_month := v.birth_month; new.notification_email := v.notification_email;
  new.onboarding_complete := v.onboarding_complete; new.updated_at := v.updated_at;
  new.status := v.status; new.auth_user_id := v.auth_user_id; -- already checked by guard_member_update
  return new;
end $$;
drop trigger if exists zz_member_self_edit_only on public.members;
create trigger zz_member_self_edit_only before update on public.members
  for each row execute function private.care_member_self_edit_only();

create or replace function private.care_agreement_self_edit_only()
returns trigger language plpgsql set search_path = '' as $$
declare v public.service_agreements;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false) then return new; end if;
  v := new; new := old;
  new.status := v.status; new.accepted_at := v.accepted_at; new.declined_at := v.declined_at;
  new.accepted_by_name := v.accepted_by_name; new.acknowledged_terms := v.acknowledged_terms;
  new.public_token_used_at := v.public_token_used_at; new.updated_at := v.updated_at;
  return new;
end $$;
drop trigger if exists zz_agreement_self_edit_only on public.service_agreements;
create trigger zz_agreement_self_edit_only before update on public.service_agreements
  for each row execute function private.care_agreement_self_edit_only();

create or replace function private.care_property_self_edit_only()
returns trigger language plpgsql set search_path = '' as $$
declare v public.properties;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false) then return new; end if;
  v := new; new := old;
  new.access_notes := v.access_notes;
  return new;
end $$;
drop trigger if exists zz_property_self_edit_only on public.properties;
create trigger zz_property_self_edit_only before update on public.properties
  for each row execute function private.care_property_self_edit_only();

revoke all on function private.care_member_self_edit_only(), private.care_agreement_self_edit_only(),
  private.care_property_self_edit_only() from public, anon, authenticated;
