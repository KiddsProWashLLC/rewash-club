-- Text marketing add-on: text blasts only unlock when a company pays for it.
--
-- Each text blast costs ReWash Club about 1.3 cents per text at Twilio. The
-- add-on ($29/month on the company's ReWash Club billing) includes 1,000
-- texts a month; extra texts are prepaid packs. Email campaigns stay free.
-- Companies whose CRM is comped (crm_subscriptions.exempt, e.g. Kidds) send
-- without limit.
--
-- One number per company: older companies whose registration covers service
-- texts only file a combined (service + marketing) registration, then move
-- their one number onto it once approved. These columns remember the old
-- registration so it can be removed after the switch.
--
-- Only the edge functions (service role) read or write the new tables.
-- Safe to run more than once.

alter table public.messaging_registrations
  add column if not exists replaced_messaging_service_sid text,
  add column if not exists replaced_campaign_sid text,
  add column if not exists marketing_switched_at timestamptz;

create table if not exists public.organization_text_billing (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  status text not null default 'none'
    check (status in ('none', 'active', 'past_due', 'unpaid', 'canceled', 'comped')),
  stripe_subscription_id text,
  livemode boolean,
  monthly_allowance integer not null default 1000 check (monthly_allowance >= 0),
  period text not null default to_char(timezone('utc', now()), 'YYYY-MM'),
  used_this_period integer not null default 0 check (used_this_period >= 0),
  sent_this_period integer not null default 0 check (sent_this_period >= 0),
  credits integer not null default 0 check (credits >= 0),
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  comped_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.text_credit_purchases (
  id text primary key, -- Stripe Checkout session id, or owner:<uuid> for free texts
  organization_id uuid not null references public.organizations(id) on delete cascade,
  texts integer not null check (texts > 0),
  amount numeric(10, 2) not null default 0,
  livemode boolean,
  created_at timestamptz not null default now()
);
create index if not exists text_credit_purchases_org_idx on public.text_credit_purchases (organization_id, created_at desc);

alter table public.organization_text_billing enable row level security;
alter table public.text_credit_purchases enable row level security;
revoke all on public.organization_text_billing, public.text_credit_purchases from anon, authenticated;
grant all on public.organization_text_billing, public.text_credit_purchases to service_role;

-- Take (p_count > 0) or give back (p_count < 0) texts. Uses this month's
-- allowance first, then prepaid credits. Never goes below zero: returns
-- {ok:false} instead, and nothing is taken.
create or replace function public.care_text_usage(p_org uuid, p_count integer)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r public.organization_text_billing%rowtype;
  v_period text := to_char(timezone('utc', now()), 'YYYY-MM');
  v_exempt boolean;
  v_included integer;
  v_from_included integer;
  v_back integer;
begin
  select coalesce(bool_or(exempt), false) into v_exempt
    from public.crm_subscriptions where organization_id = p_org;
  insert into public.organization_text_billing (organization_id) values (p_org)
    on conflict (organization_id) do nothing;
  select * into r from public.organization_text_billing where organization_id = p_org for update;
  if r.period <> v_period then
    update public.organization_text_billing
       set period = v_period, used_this_period = 0, sent_this_period = 0, updated_at = now()
     where organization_id = p_org;
    r.used_this_period := 0;
    r.sent_this_period := 0;
  end if;

  if p_count = 0 then
    return jsonb_build_object('ok', true);
  end if;

  if p_count < 0 then
    v_back := -p_count;
    if v_exempt then
      update public.organization_text_billing
         set sent_this_period = greatest(0, sent_this_period - v_back), updated_at = now()
       where organization_id = p_org;
    else
      update public.organization_text_billing
         set used_this_period = greatest(0, used_this_period - least(v_back, used_this_period)),
             credits = credits + greatest(0, v_back - used_this_period),
             sent_this_period = greatest(0, sent_this_period - v_back),
             updated_at = now()
       where organization_id = p_org;
    end if;
    return jsonb_build_object('ok', true);
  end if;

  if v_exempt then
    update public.organization_text_billing
       set sent_this_period = sent_this_period + p_count, updated_at = now()
     where organization_id = p_org;
    return jsonb_build_object('ok', true, 'unlimited', true);
  end if;

  if r.status not in ('active', 'past_due', 'comped') then
    return jsonb_build_object('ok', false, 'reason', 'addon_needed');
  end if;

  v_included := greatest(0, r.monthly_allowance - r.used_this_period);
  if v_included + r.credits < p_count then
    return jsonb_build_object('ok', false, 'reason', 'out_of_texts', 'left', v_included + r.credits);
  end if;
  v_from_included := least(v_included, p_count);
  update public.organization_text_billing
     set used_this_period = used_this_period + v_from_included,
         credits = credits - (p_count - v_from_included),
         sent_this_period = sent_this_period + p_count,
         updated_at = now()
   where organization_id = p_org;
  return jsonb_build_object('ok', true, 'left', v_included + r.credits - p_count);
end;
$$;

-- Add prepaid texts once per purchase (a webhook retry adds nothing).
create or replace function public.care_text_add_credits(p_org uuid, p_texts integer, p_purchase_id text, p_amount numeric, p_livemode boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_inserted integer;
begin
  if p_texts is null or p_texts <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_texts');
  end if;
  insert into public.text_credit_purchases (id, organization_id, texts, amount, livemode)
    values (p_purchase_id, p_org, p_texts, coalesce(p_amount, 0), p_livemode)
    on conflict (id) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  insert into public.organization_text_billing (organization_id, credits) values (p_org, p_texts)
    on conflict (organization_id) do update
      set credits = public.organization_text_billing.credits + excluded.credits, updated_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.care_text_usage(uuid, integer) from public, anon, authenticated;
revoke all on function public.care_text_add_credits(uuid, integer, text, numeric, boolean) from public, anon, authenticated;
grant execute on function public.care_text_usage(uuid, integer) to service_role;
grant execute on function public.care_text_add_credits(uuid, integer, text, numeric, boolean) to service_role;
