create or replace function public.care_guard_agreement_member_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  is_trusted boolean := coalesce((select auth.jwt()->'app_metadata'->>'role') = 'admin', false)
    or coalesce((select auth.role()) = 'service_role', false);
begin
  if is_trusted then return new; end if;
  new.member_id:=old.member_id;new.property_id:=old.property_id;new.title:=old.title;new.starts_on:=old.starts_on;new.expires_on:=old.expires_on;
  new.billing_frequency:=old.billing_frequency;new.recurring_amount:=old.recurring_amount;new.annual_recurring_value:=old.annual_recurring_value;new.setup_amount:=old.setup_amount;new.terms:=old.terms;new.internal_notes:=old.internal_notes;
  new.service_schedule:=old.service_schedule;new.visit_months:=old.visit_months;new.included_benefits:=old.included_benefits;new.terms_version:=old.terms_version;
  new.sent_at:=old.sent_at;new.created_at:=old.created_at;
  if old.status not in ('sent','viewed') or new.status not in ('accepted','declined') then raise exception 'Agreement status cannot be changed.'; end if;
  if new.status='accepted' then new.accepted_at:=now();new.declined_at:=null;new.accepted_by_name:=trim(new.accepted_by_name);new.acknowledged_terms:=true; else new.declined_at:=now();new.accepted_at:=null;new.accepted_by_name:=null;new.acknowledged_terms:=false; end if;
  new.updated_at:=now();return new;
end
$$;
