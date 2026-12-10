-- Customers can edit only the fields the portal lets them edit.
-- Applies ONLY when the person editing is that customer (their own login).
-- Staff, admins, owners, technicians, the platform owner and server code
-- are never affected.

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
  new.status := v.status; new.auth_user_id := v.auth_user_id;
  return new;
end $$;
drop trigger if exists zz_member_self_edit_only on public.members;
create trigger zz_member_self_edit_only before update on public.members
  for each row execute function private.care_member_self_edit_only();

create or replace function private.care_agreement_self_edit_only()
returns trigger language plpgsql set search_path = '' as $$
declare v public.service_agreements; me uuid := (select auth.uid()); org uuid;
begin
  if me is null or current_user not in ('authenticated', 'anon') then return new; end if;
  select m.organization_id into org from public.members m where m.id = old.member_id and m.auth_user_id = me;
  if org is null or private.has_organization_role(org, array['owner','admin','staff']) then return new; end if;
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
declare v public.properties; me uuid := (select auth.uid()); org uuid;
begin
  if me is null or current_user not in ('authenticated', 'anon') then return new; end if;
  select m.organization_id into org from public.members m where m.id = old.member_id and m.auth_user_id = me;
  if org is null or private.has_organization_role(org, array['owner','admin','staff']) then return new; end if;
  v := new; new := old;
  new.access_notes := v.access_notes;
  return new;
end $$;
drop trigger if exists zz_property_self_edit_only on public.properties;
create trigger zz_property_self_edit_only before update on public.properties
  for each row execute function private.care_property_self_edit_only();

revoke all on function private.care_member_self_edit_only(), private.care_agreement_self_edit_only(),
  private.care_property_self_edit_only() from public, anon, authenticated;
