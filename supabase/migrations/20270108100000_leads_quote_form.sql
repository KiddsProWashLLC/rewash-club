-- Leads and the public quote request form.
--
--   * leads: people who asked for a quote (from the company's public form) or
--     that staff typed in after a call. Stages: new, contacted, quoted, won,
--     lost. A lead becomes a customer (members row) when staff add them, and
--     its stage follows its estimate: writing one makes it quoted, approving
--     it makes it won, declining it makes it lost.
--   * organization_sales_settings.quote_form_enabled / quote_form_intro: the
--     form's on/off switch and the short line at its top.
--   * care_quote_form(slug): what the public form needs (on/off, intro, the
--     company's service names). care_submit_quote_request(slug, payload):
--     the form's submit. Both run for anonymous visitors and only ever expose
--     the company's public service names; a submit never says whether the
--     person is already a customer.
--   * A new form lead alerts the company (bell, email, text) as
--     "lead_received", section Leads.
--
-- Staff (owner, admin, staff) manage their own company's leads. Technicians
-- and members can't see them.
--
-- Safe to run more than once.

begin;

-- 1. Leads ------------------------------------------------------------------------

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  status text not null default 'new'
    check (status in ('new','contacted','quoted','won','lost')),
  first_name text not null default '',
  last_name text not null default '',
  email text,
  phone text,
  address_line1 text,
  city text,
  state text,
  postal_code text,
  square_feet integer check (square_feet is null or square_feet between 1 and 200000),
  services text[] not null default '{}',
  message text,
  lead_source text,
  origin text not null default 'manual' check (origin in ('form','manual')),
  sms_consent boolean not null default false,
  sms_consent_at timestamptz,
  member_id uuid references public.members(id) on delete set null,
  estimate_id uuid references public.estimates(id) on delete set null,
  lost_reason text,
  notes text,
  contacted_at timestamptz,
  won_at timestamptz,
  lost_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists leads_org_idx on public.leads (organization_id, created_at desc);
create index if not exists leads_member_idx on public.leads (member_id);
create index if not exists leads_estimate_idx on public.leads (estimate_id);

alter table public.leads enable row level security;
drop policy if exists leads_staff on public.leads;
create policy leads_staff on public.leads
  for all to authenticated
  using (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  )
  with check (
    private.has_organization_role(organization_id, array['owner','admin','staff'])
    or private.is_platform_owner()
  );
revoke all on public.leads from anon;
grant select, insert, update, delete on public.leads to authenticated;

-- A lead's customer must belong to the lead's company; stamp the stage times.
create or replace function private.care_lead_before_write()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.member_id is not null and not exists (
    select 1 from public.members m
    where m.id = new.member_id and m.organization_id = new.organization_id
  ) then
    raise exception 'That customer belongs to another company.' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'contacted' and new.contacted_at is null then new.contacted_at := now(); end if;
    if new.status = 'won' then new.won_at := coalesce(new.won_at, now()); new.lost_at := null; end if;
    if new.status = 'lost' then new.lost_at := coalesce(new.lost_at, now()); new.won_at := null; end if;
    if new.status not in ('won','lost') then new.won_at := null; new.lost_at := null; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists care_lead_before_write on public.leads;
create trigger care_lead_before_write
  before insert or update on public.leads
  for each row execute function private.care_lead_before_write();

-- 2. Form settings ----------------------------------------------------------------

alter table public.organization_sales_settings add column if not exists quote_form_enabled boolean not null default true;
alter table public.organization_sales_settings add column if not exists quote_form_intro text;

-- 3. Public form ------------------------------------------------------------------

create or replace function public.care_quote_form(p_slug text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_org public.organizations%rowtype;
  v_settings public.organization_sales_settings%rowtype;
  v_services jsonb;
begin
  select * into v_org from public.organizations where slug = lower(trim(coalesce(p_slug, '')));
  if not found then return null; end if;
  select * into v_settings from public.organization_sales_settings where organization_id = v_org.id;
  select coalesce(jsonb_agg(x.name order by x.sort_order, x.name), '[]'::jsonb) into v_services
  from (
    select distinct on (lower(trim(c.name))) trim(c.name) as name, coalesce(c.sort_order, 0) as sort_order
    from public.organization_service_catalog c
    where c.organization_id = v_org.id and coalesce(c.active, true) and length(trim(coalesce(c.name, ''))) > 0
    order by lower(trim(c.name)), c.sort_order
    limit 40
  ) x;
  return jsonb_build_object(
    'enabled', coalesce(v_settings.quote_form_enabled, true),
    'intro', v_settings.quote_form_intro,
    'services', v_services,
    'offers_plans', coalesce((to_jsonb(v_org) ->> 'offers_plans')::boolean, true)
  );
end $$;
revoke all on function public.care_quote_form(text) from public;
grant execute on function public.care_quote_form(text) to anon, authenticated;

create or replace function public.care_submit_quote_request(p_slug text, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_org public.organizations%rowtype;
  v_enabled boolean;
  v_first text := left(trim(coalesce(p_payload ->> 'first_name', '')), 80);
  v_last text := left(trim(coalesce(p_payload ->> 'last_name', '')), 80);
  v_email text := lower(trim(coalesce(p_payload ->> 'email', '')));
  v_phone text := left(trim(coalesce(p_payload ->> 'phone', '')), 40);
  v_digits text := regexp_replace(coalesce(p_payload ->> 'phone', ''), '\D', '', 'g');
  v_address text := left(trim(coalesce(p_payload ->> 'address', '')), 200);
  v_city text := left(trim(coalesce(p_payload ->> 'city', '')), 80);
  v_state text := left(trim(coalesce(p_payload ->> 'state', '')), 40);
  v_zip text := left(trim(coalesce(p_payload ->> 'zip', '')), 20);
  v_message text := left(trim(coalesce(p_payload ->> 'message', '')), 2000);
  v_source text := left(trim(coalesce(p_payload ->> 'source', '')), 40);
  v_sqft integer;
  v_services text[];
  v_consent boolean := coalesce((p_payload ->> 'sms_consent')::boolean, false);
begin
  select * into v_org from public.organizations where slug = lower(trim(coalesce(p_slug, '')));
  if not found then raise exception 'This quote form link is not valid.'; end if;
  select coalesce(s.quote_form_enabled, true) into v_enabled
    from public.organization_sales_settings s where s.organization_id = v_org.id;
  if v_enabled is false then raise exception '% is not taking quote requests online right now.', v_org.name; end if;

  -- Bots fill the hidden "website" box; give them the normal thanks and save nothing.
  if length(trim(coalesce(p_payload ->> 'website', ''))) > 0 then
    return jsonb_build_object('ok', true, 'company_name', v_org.name);
  end if;

  if length(v_first) < 1 or length(v_last) < 1 then raise exception 'Enter your first and last name.'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 254 then
    raise exception 'Enter a valid email address.';
  end if;
  if length(v_digits) < 10 or length(v_digits) > 15 then raise exception 'Enter a phone number we can reach you at.'; end if;
  if length(v_address) < 3 or length(v_city) < 2 then raise exception 'Enter the address of the property.'; end if;

  begin
    v_sqft := nullif(regexp_replace(coalesce(p_payload ->> 'square_feet', ''), '\D', '', 'g'), '')::integer;
  exception when others then v_sqft := null; end;
  if v_sqft is not null and (v_sqft < 100 or v_sqft > 200000) then v_sqft := null; end if;

  select coalesce(array_agg(left(trim(s), 80)), '{}') into v_services
  from (select jsonb_array_elements_text(coalesce(p_payload -> 'services', '[]'::jsonb)) as s limit 20) x
  where length(trim(s)) > 0;

  -- Double taps and repeats: one lead per email or phone every 10 minutes.
  if exists (
    select 1 from public.leads l
    where l.organization_id = v_org.id and l.origin = 'form'
      and l.created_at > now() - interval '10 minutes'
      and (lower(l.email) = v_email or regexp_replace(coalesce(l.phone, ''), '\D', '', 'g') = v_digits)
  ) then
    return jsonb_build_object('ok', true, 'company_name', v_org.name);
  end if;
  -- Flood guard per company.
  if (select count(*) from public.leads l
      where l.organization_id = v_org.id and l.origin = 'form'
        and l.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'We are getting a lot of requests right now. Please try again in an hour.';
  end if;

  insert into public.leads (
    organization_id, status, first_name, last_name, email, phone,
    address_line1, city, state, postal_code, square_feet, services, message,
    lead_source, origin, sms_consent, sms_consent_at, created_by
  ) values (
    v_org.id, 'new', v_first, v_last, v_email, v_phone,
    v_address, v_city, nullif(v_state, ''), nullif(v_zip, ''), v_sqft, v_services, nullif(v_message, ''),
    coalesce(nullif(v_source, ''), 'Website'), 'form', v_consent,
    case when v_consent then now() end, null
  );
  return jsonb_build_object('ok', true, 'company_name', v_org.name);
end $$;
revoke all on function public.care_submit_quote_request(text, jsonb) from public;
grant execute on function public.care_submit_quote_request(text, jsonb) to anon, authenticated;

-- 4. Lead -> customer ---------------------------------------------------------------

-- Links a lead to the customer staff made from it. When the person ticked the
-- form's optional text box, that consent goes on the customer too (never over
-- a STOP).
create or replace function public.care_admin_lead_customer(p_lead_id uuid, p_member_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_lead public.leads%rowtype;
  v_member public.members%rowtype;
  v_digits text;
begin
  select * into v_lead from public.leads where id = p_lead_id;
  if not found then raise exception 'Lead not found.'; end if;
  if not (private.has_organization_role(v_lead.organization_id, array['owner','admin','staff'])
          or private.is_platform_owner()) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into v_member from public.members where id = p_member_id;
  if not found or v_member.organization_id <> v_lead.organization_id then
    raise exception 'That customer belongs to another company.' using errcode = '42501';
  end if;
  update public.leads
    set member_id = p_member_id,
        status = case when status = 'new' then 'contacted' else status end
    where id = p_lead_id;

  v_digits := right(regexp_replace(coalesce(v_member.phone, v_lead.phone, ''), '\D', '', 'g'), 10);
  if v_lead.sms_consent and length(v_digits) = 10 then
    insert into public.customer_communication_preferences (
      member_id, organization_id, normalized_phone, sms_consent_status,
      consent_source, consent_note, consent_captured_at, opted_out_at, updated_at
    ) values (
      p_member_id, v_lead.organization_id, '+1' || v_digits, 'opted_in',
      'quote_request_form',
      'Optional unchecked text box ticked on the online quote request form.',
      coalesce(v_lead.sms_consent_at, v_lead.created_at), null, now()
    )
    on conflict (member_id) do update
      set normalized_phone = excluded.normalized_phone,
          sms_consent_status = 'opted_in',
          consent_source = excluded.consent_source,
          consent_note = excluded.consent_note,
          consent_captured_at = excluded.consent_captured_at,
          updated_at = now()
      where public.customer_communication_preferences.sms_consent_status
            not in ('opted_out', 'opted_in');
  end if;
end $$;
revoke all on function public.care_admin_lead_customer(uuid, uuid) from public, anon;
grant execute on function public.care_admin_lead_customer(uuid, uuid) to authenticated;

-- 5. Stage follows the estimate -------------------------------------------------------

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
        where estimate_id = new.id and status not in ('won','lost');
    end if;
  end if;
  return new;
exception when others then
  raise warning 'lead stage not updated: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_lead_follow_estimate on public.estimates;
create trigger care_lead_follow_estimate
  after insert or update of status on public.estimates
  for each row execute function private.care_lead_follow_estimate();

-- 6. Alert the company ----------------------------------------------------------------

create or replace function private.care_notify_lead()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.origin = 'form' then
    perform private.care_admin_notify(
      new.organization_id, 'lead_received',
      'New quote request from ' || coalesce(nullif(trim(new.first_name || ' ' || new.last_name), ''), 'the website'),
      concat_ws(' · ',
        nullif(array_to_string(new.services, ', '), ''),
        new.phone,
        nullif(concat_ws(', ', new.address_line1, new.city), ''),
        'Source: ' || coalesce(new.lead_source, 'Website')),
      'Leads', null, 'lead:' || new.id);
  end if;
  return new;
exception when others then
  raise warning 'lead notification skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_notify_lead on public.leads;
create trigger care_notify_lead
  after insert on public.leads
  for each row execute function private.care_notify_lead();

commit;
