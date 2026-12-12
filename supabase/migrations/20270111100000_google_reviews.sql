-- Google reviews (NiceJob style), on top of Automations (20270110100000).
--
--   * organization_review_settings: each company's own Google review link,
--     its Google rating (from Google Places, or from Google Business Profile
--     once connected), the "Ask for a Google review" form (message boxes,
--     how many asks, how far apart) and where reviews show (website widget,
--     estimates, quote form).
--   * automations: system_key marks the ready-made review automation the
--     Reviews screen builds; stop_on_review stops a run when the person taps
--     the Google button, sends private feedback, or their review shows up.
--     New triggers: visit_completed (plan visit done) and service_completed
--     (plan visit or one-time job done).
--   * review_requests: one per person per run. Its short code makes the
--     customer's link /r/<code>. Records opened, tapped Google, private
--     feedback, and reviewed (matched from Google).
--   * review_feedback: what customers tell the company privately. Alerts
--     the team.
--   * reviews: reviews pulled from Google Business Profile, plus ones the
--     company adds by hand (copied from Facebook, Nextdoor...). Featured /
--     hidden decide what the website widget, estimates and quote form show.
--   * organization_google_business: the connected Google Business Profile
--     location (refresh token never leaves the server).
--
-- The customer page never asks for stars before showing the Google button
-- and always shows it: Google's rules ban "review gating".
--
-- Safe to run more than once.

begin;

-- 1. Settings -------------------------------------------------------------------------

create table if not exists public.organization_review_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  google_review_url text check (google_review_url is null or google_review_url ~ '^https://'),
  google_place_id text,
  google_place_name text,
  google_place_address text,
  google_rating numeric(2,1),
  google_review_count integer,
  rating_checked_at timestamptz,
  ask jsonb not null default '{}'::jsonb,
  widget_enabled boolean not null default true,
  show_on_estimates boolean not null default true,
  show_on_quote_form boolean not null default true,
  widget_min_rating smallint not null default 4 check (widget_min_rating between 1 and 5),
  updated_at timestamptz not null default now()
);
alter table public.organization_review_settings enable row level security;
drop policy if exists organization_review_settings_staff on public.organization_review_settings;
create policy organization_review_settings_staff on public.organization_review_settings
  for all to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner())
  with check (private.has_organization_role(organization_id, array['owner','admin']) or private.is_platform_owner());
revoke all on public.organization_review_settings from anon;
grant select, insert, update on public.organization_review_settings to authenticated;

-- 2. Automations: review stop rule, system automations, new triggers -------------------

alter table public.automations add column if not exists stop_on_review boolean not null default false;
alter table public.automations add column if not exists system_key text;
create unique index if not exists automations_system_key_idx
  on public.automations (organization_id, system_key) where system_key is not null;
alter table public.automations drop constraint if exists automations_trigger_type_check;
alter table public.automations add constraint automations_trigger_type_check
  check (trigger_type in ('lead_created','lead_stage','tag_added','estimate_sent','estimate_approved',
                          'estimate_declined','job_completed','visit_completed','service_completed',
                          'invoice_paid','manual'));
alter table public.automation_runs add column if not exists visit_id uuid;

-- 3. Requests, feedback, reviews ----------------------------------------------------------

create table if not exists public.review_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null unique check (code ~ '^[A-Za-z0-9]{10}$'),
  member_id uuid references public.members(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  run_id uuid references public.automation_runs(id) on delete set null,
  sent_count integer not null default 0,
  last_sent_at timestamptz,
  opened_at timestamptz,
  clicked_at timestamptz,
  feedback_at timestamptz,
  reviewed_at timestamptz,
  review_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists review_requests_org_idx on public.review_requests (organization_id, created_at desc);
create index if not exists review_requests_member_idx on public.review_requests (member_id);
create index if not exists review_requests_lead_idx on public.review_requests (lead_id);
create unique index if not exists review_requests_run_idx on public.review_requests (run_id) where run_id is not null;

create table if not exists public.review_feedback (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  request_id uuid references public.review_requests(id) on delete set null,
  member_id uuid references public.members(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  rating smallint check (rating is null or rating between 1 and 5),
  message text not null check (length(message) between 1 and 2000),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists review_feedback_org_idx on public.review_feedback (organization_id, created_at desc);

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  source text not null default 'manual' check (source in ('google','manual')),
  source_label text check (source_label is null or length(source_label) <= 40),
  external_id text,
  author_name text not null default '' check (length(author_name) <= 120),
  author_photo_url text,
  rating smallint check (rating is null or rating between 1 and 5),
  comment text check (comment is null or length(comment) <= 5000),
  reviewed_at timestamptz not null default now(),
  reply_text text,
  replied_at timestamptz,
  featured boolean not null default false,
  hidden boolean not null default false,
  member_id uuid references public.members(id) on delete set null,
  request_id uuid references public.review_requests(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Full (not partial) so Google sync can upsert on it; manual reviews have no external_id (nulls never clash).
create unique index if not exists reviews_external_idx on public.reviews (organization_id, external_id);
create index if not exists reviews_org_idx on public.reviews (organization_id, reviewed_at desc);

alter table public.review_requests enable row level security;
alter table public.review_feedback enable row level security;
alter table public.reviews enable row level security;

drop policy if exists review_requests_staff on public.review_requests;
create policy review_requests_staff on public.review_requests
  for select to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());
drop policy if exists review_feedback_staff on public.review_feedback;
create policy review_feedback_staff on public.review_feedback
  for all to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner())
  with check (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());
drop policy if exists reviews_staff on public.reviews;
create policy reviews_staff on public.reviews
  for all to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner())
  with check (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());

revoke all on public.review_requests, public.review_feedback, public.reviews from anon;
grant select on public.review_requests to authenticated;
grant select, update, delete on public.review_feedback to authenticated;
grant select, insert, update, delete on public.reviews to authenticated;

-- Staff can only add and change their own (manual) reviews' text; Google
-- reviews' text and replies come from Google. Featured/hidden work for both.
create or replace function private.care_reviews_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'authenticated' then
    new.updated_at := now();
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.source := 'manual';
    new.external_id := null;
    new.reply_text := null;
    new.replied_at := null;
  elsif old.source = 'google' then
    new.source := old.source; new.external_id := old.external_id; new.author_name := old.author_name;
    new.author_photo_url := old.author_photo_url; new.rating := old.rating; new.comment := old.comment;
    new.reviewed_at := old.reviewed_at; new.reply_text := old.reply_text; new.replied_at := old.replied_at;
  else
    new.source := 'manual';
    new.external_id := null;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists care_reviews_guard on public.reviews;
create trigger care_reviews_guard before insert or update on public.reviews
  for each row execute function private.care_reviews_guard();

-- 4. Google Business Profile connection (server only for tokens) -------------------------

create table if not exists public.organization_google_business (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  refresh_token text,
  account_name text,
  location_name text,
  location_title text,
  location_address text,
  place_id text,
  status text not null default 'active' check (status in ('active','choose_location','error')),
  locations jsonb,
  connected_by uuid references auth.users(id) on delete set null,
  connected_at timestamptz not null default now(),
  last_sync_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
alter table public.organization_google_business enable row level security;
drop policy if exists organization_google_business_staff on public.organization_google_business;
create policy organization_google_business_staff on public.organization_google_business
  for select to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());
revoke all on public.organization_google_business from anon, authenticated;
grant select (organization_id, account_name, location_name, location_title, location_address, place_id, status,
              connected_at, last_sync_at, last_error, updated_at)
  on public.organization_google_business to authenticated;

create table if not exists public.google_connect_states (
  state_hash text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes'
);
alter table public.google_connect_states enable row level security;
revoke all on public.google_connect_states from anon, authenticated;

insert into public.internal_cron_secrets(key, secret)
values ('google_reviews',
  replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- 5. Starting runs when a visit or job is finished ---------------------------------------

-- care_automation_fire (20270110100000) reads job_id/estimate_id/invoice_id
-- from p_refs; visit_id is kept on the run too.
create or replace function private.care_automation_on_visit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_org uuid;
begin
  if new.status = 'completed' and old.status is distinct from 'completed' and new.member_id is not null then
    select organization_id into v_org from public.members where id = new.member_id;
    if v_org is null then return new; end if;
    if private.care_automation_fire(v_org, 'visit_completed', null, new.member_id, jsonb_build_object('visit_id', new.id))
       + private.care_automation_fire(v_org, 'service_completed', null, new.member_id, jsonb_build_object('visit_id', new.id)) > 0 then
      update public.automation_runs set visit_id = new.id
        where member_id = new.member_id and visit_id is null and status = 'waiting'
          and started_at > now() - interval '1 minute';
    end if;
  end if;
  return new;
exception when others then
  raise warning 'visit automations skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists care_automation_on_visit on public.visits;
create trigger care_automation_on_visit
  after update of status on public.visits
  for each row execute function private.care_automation_on_visit();

create or replace function private.care_automation_on_job()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    perform private.care_automation_fire(new.organization_id, 'job_completed', null, new.member_id, jsonb_build_object('job_id', new.id));
    perform private.care_automation_fire(new.organization_id, 'service_completed', null, new.member_id, jsonb_build_object('job_id', new.id));
  end if;
  return new;
exception when others then
  raise warning 'job automations skipped: %', sqlerrm;
  return new;
end $$;

-- 6. The customer's page (/r/<code>), no login ---------------------------------------------

-- Stops this person's review asking (any automation that stops on review).
create or replace function private.care_review_stop_runs(p_request public.review_requests, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update public.automation_runs r
    set status = 'stopped', stop_reason = p_reason, finished_at = now(), next_run_at = null, updated_at = now()
    from public.automations a
    where a.id = r.automation_id and a.stop_on_review
      and r.organization_id = p_request.organization_id
      and r.status in ('waiting','running')
      and (r.id = p_request.run_id
           or (p_request.member_id is not null and r.member_id = p_request.member_id)
           or (p_request.lead_id is not null and r.lead_id = p_request.lead_id));
end $$;

create or replace function public.care_review_page(p_code text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.review_requests%rowtype;
  o public.organizations%rowtype;
  s public.organization_review_settings%rowtype;
  v_first text;
begin
  if coalesce(p_code, '') !~ '^[A-Za-z0-9]{10}$' then return null; end if;
  select * into r from public.review_requests where code = p_code;
  if not found then return null; end if;
  select * into o from public.organizations where id = r.organization_id;
  select * into s from public.organization_review_settings where organization_id = r.organization_id;
  if r.opened_at is null then
    update public.review_requests set opened_at = now() where id = r.id;
  end if;
  select coalesce(
    (select first_name from public.members where id = r.member_id),
    (select first_name from public.leads where id = r.lead_id), '') into v_first;
  return jsonb_build_object(
    'company', o.name,
    'logo_url', o.logo_url,
    'primary_color', o.primary_color,
    'accent_color', o.accent_color,
    'support_email', o.support_email,
    'first_name', v_first,
    'has_google', s.google_review_url is not null,
    'rating', s.google_rating,
    'review_count', s.google_review_count,
    'clicked', r.clicked_at is not null,
    'feedback_sent', r.feedback_at is not null
  );
end $$;
revoke all on function public.care_review_page(text) from public;
grant execute on function public.care_review_page(text) to anon, authenticated;

-- Tapped "Leave a Google review": remember it, stop the asking, hand back the link.
create or replace function public.care_review_click(p_code text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  r public.review_requests%rowtype;
  v_url text;
begin
  if coalesce(p_code, '') !~ '^[A-Za-z0-9]{10}$' then return null; end if;
  select * into r from public.review_requests where code = p_code;
  if not found then return null; end if;
  select google_review_url into v_url from public.organization_review_settings where organization_id = r.organization_id;
  if v_url is null then return null; end if;
  if r.clicked_at is null then
    update public.review_requests set clicked_at = now() where id = r.id;
    perform private.care_review_stop_runs(r, 'reviewed');
  end if;
  return v_url;
end $$;
revoke all on function public.care_review_click(text) from public;
grant execute on function public.care_review_click(text) to anon, authenticated;

-- Private feedback: saved for the company, team alerted, asking stops.
create or replace function public.care_review_feedback(p_code text, p_rating integer, p_message text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  r public.review_requests%rowtype;
  v_name text;
  v_msg text := left(trim(coalesce(p_message, '')), 2000);
begin
  if coalesce(p_code, '') !~ '^[A-Za-z0-9]{10}$' then return false; end if;
  if length(v_msg) < 2 then raise exception 'Write a few words first.'; end if;
  select * into r from public.review_requests where code = p_code;
  if not found then return false; end if;
  -- A handful per link is plenty; stops someone flooding the company.
  if (select count(*) from public.review_feedback where request_id = r.id) >= 5 then
    raise exception 'Thanks, we already have your feedback.';
  end if;
  insert into public.review_feedback (organization_id, request_id, member_id, lead_id, rating, message)
  values (r.organization_id, r.id, r.member_id, r.lead_id,
          case when p_rating between 1 and 5 then p_rating end, v_msg);
  update public.review_requests set feedback_at = coalesce(feedback_at, now()) where id = r.id;
  perform private.care_review_stop_runs(r, 'feedback');
  select coalesce(
    nullif(trim((select coalesce(first_name, '') || ' ' || coalesce(last_name, '') from public.members where id = r.member_id)), ''),
    nullif(trim((select coalesce(first_name, '') || ' ' || coalesce(last_name, '') from public.leads where id = r.lead_id)), ''),
    'A customer') into v_name;
  perform private.care_admin_notify(
    r.organization_id, 'review_feedback',
    'Private feedback from ' || v_name || case when p_rating between 1 and 5 then ' (' || p_rating || ' stars)' else '' end,
    v_msg, 'Reviews', r.member_id, 'review_feedback:' || r.id || ':' || (select count(*) from public.review_feedback where request_id = r.id));
  return true;
end $$;
revoke all on function public.care_review_feedback(text, integer, text) from public;
grant execute on function public.care_review_feedback(text, integer, text) to anon, authenticated;

-- 7. Public reviews for the website widget, estimates and the quote form -----------------

create or replace function public.care_public_reviews(p_slug text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  o public.organizations%rowtype;
  s public.organization_review_settings%rowtype;
  v_reviews jsonb;
begin
  select * into o from public.organizations where slug = lower(trim(coalesce(p_slug, '')));
  if not found then return null; end if;
  select * into s from public.organization_review_settings where organization_id = o.id;
  if not found then
    return jsonb_build_object('company', o.name, 'widget', false, 'estimates', false, 'quote_form', false, 'reviews', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(x.j order by x.featured desc, x.reviewed_at desc), '[]'::jsonb) into v_reviews
  from (
    select v.featured, v.reviewed_at, jsonb_build_object(
      'name', v.author_name,
      'photo', v.author_photo_url,
      'rating', v.rating,
      'comment', left(v.comment, 600),
      'date', v.reviewed_at,
      'source', case when v.source = 'google' then 'Google' else coalesce(nullif(v.source_label, ''), 'Customer review') end,
      'reply', case when v.source = 'google' then left(v.reply_text, 400) end
    ) as j
    from public.reviews v
    where v.organization_id = o.id and not v.hidden
      and length(trim(coalesce(v.comment, ''))) > 0
      and (v.featured or coalesce(v.rating, 5) >= s.widget_min_rating)
    order by v.featured desc, v.reviewed_at desc
    limit 12
  ) x;
  return jsonb_build_object(
    'company', o.name,
    'logo_url', o.logo_url,
    'primary_color', o.primary_color,
    'accent_color', o.accent_color,
    'widget', s.widget_enabled,
    'estimates', s.show_on_estimates,
    'quote_form', s.show_on_quote_form,
    'rating', s.google_rating,
    'review_count', s.google_review_count,
    'review_url', s.google_review_url,
    'reviews', v_reviews
  );
end $$;
revoke all on function public.care_public_reviews(text) from public;
grant execute on function public.care_public_reviews(text) to anon, authenticated;

commit;

-- Pull new Google reviews every 2 hours and refresh ratings (skipped when no company uses it).
select cron.unschedule('rewash-google-reviews')
  where exists (select 1 from cron.job where jobname = 'rewash-google-reviews');
select cron.schedule(
  'rewash-google-reviews',
  '23 */2 * * *',
  $cron$
    select net.http_post(
      url := 'https://fnanozxzisjryotyntwl.supabase.co/functions/v1/google-business',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-rewash-cron-secret', (select secret from public.internal_cron_secrets where key = 'google_reviews')
      ),
      body := '{"action":"tick"}'::jsonb,
      timeout_milliseconds := 120000
    )
    where exists (select 1 from public.organization_google_business where status = 'active')
       or exists (select 1 from public.organization_review_settings where google_place_id is not null);
  $cron$
);
select cron.unschedule('rewash-google-states')
  where exists (select 1 from cron.job where jobname = 'rewash-google-states');
select cron.schedule('rewash-google-states', '29 4 * * *',
  $cron$ delete from public.google_connect_states where expires_at < now(); $cron$);
