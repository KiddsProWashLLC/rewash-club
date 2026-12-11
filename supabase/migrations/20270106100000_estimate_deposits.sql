-- Deposits on estimates (one-time work).
--
-- An estimate can ask for a deposit to book: a percent of the option the
-- customer picks, or a fixed amount. When the customer approves a one-time
-- option, the job remembers the deposit due; the customer pays it by card on
-- the estimate page (or staff record cash/check on the job). When the job is
-- done, the deposit is credited on its invoice.
--
--   organization_sales_settings.deposit_percent  company default for new estimates (0 = none)
--   estimates.deposit_type / deposit_value        none | percent | fixed, and the percent or dollars
--   jobs.deposit_due / deposit_paid / deposit_paid_at
--   invoices.deposit_applied                      deposit credited when the invoice was drafted
--   payments.job_id                               a deposit payment's job
--
-- Safe to run more than once.

alter table public.organization_sales_settings
  add column if not exists deposit_percent numeric(5,2) not null default 0;
alter table public.estimates add column if not exists deposit_type text not null default 'none';
alter table public.estimates add column if not exists deposit_value numeric(10,2) not null default 0;
alter table public.jobs add column if not exists deposit_due numeric(10,2) not null default 0;
alter table public.jobs add column if not exists deposit_paid numeric(10,2) not null default 0;
alter table public.jobs add column if not exists deposit_paid_at timestamptz;
alter table public.invoices add column if not exists deposit_applied numeric(10,2) not null default 0;
alter table public.payments add column if not exists job_id uuid references public.jobs(id) on delete set null;
create index if not exists payments_job_idx on public.payments (job_id);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'organization_sales_settings_deposit_check') then
    alter table public.organization_sales_settings
      add constraint organization_sales_settings_deposit_check check (deposit_percent between 0 and 100);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'estimates_deposit_check') then
    alter table public.estimates
      add constraint estimates_deposit_check
      check (deposit_type in ('none','percent','fixed') and deposit_value >= 0
             and (deposit_type <> 'percent' or deposit_value <= 100));
  end if;
end $$;

-- What a deposit owes and what was paid is written only by the edge functions
-- (card payments, staff "Record deposit"), never by a direct edit in the app.
create or replace function private.care_deposit_protect()
returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if (select auth.role()) = 'service_role' or current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  if tg_table_name = 'jobs' then
    if tg_op = 'INSERT' then
      new.deposit_due := 0; new.deposit_paid := 0; new.deposit_paid_at := null;
    else
      new.deposit_due := old.deposit_due; new.deposit_paid := old.deposit_paid; new.deposit_paid_at := old.deposit_paid_at;
    end if;
  else
    if tg_op = 'INSERT' then new.deposit_applied := 0; else new.deposit_applied := old.deposit_applied; end if;
  end if;
  return new;
end $$;
drop trigger if exists care_deposit_protect on public.jobs;
create trigger care_deposit_protect before insert or update on public.jobs
  for each row execute function private.care_deposit_protect();
drop trigger if exists care_deposit_protect on public.invoices;
create trigger care_deposit_protect before insert or update on public.invoices
  for each row execute function private.care_deposit_protect();

-- Job finished -> invoice, now crediting any deposit paid.
-- Same as 20261216100000 otherwise. A deposit that covers the whole invoice
-- leaves it paid (nothing to send).
create or replace function private.care_job_completed()
returns trigger language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare inv_id uuid; settings public.organization_sales_settings; member_name text;
  sub numeric := 0; taxable numeric := 0; disc numeric; tax numeric; line numeric; item jsonb;
  total numeric; dep numeric; fully_paid boolean;
begin
  if new.status <> 'completed' or old.status = 'completed' then return new; end if;
  if exists (select 1 from public.invoices where job_id = new.id and status <> 'void') then return new; end if;
  insert into public.organization_sales_settings (organization_id) values (new.organization_id)
  on conflict (organization_id) do nothing;
  select * into settings from public.organization_sales_settings where organization_id = new.organization_id;
  for item in select * from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) loop
    line := greatest(
      round(coalesce(nullif(item->>'quantity','')::numeric, 1) * coalesce(nullif(item->>'unit_price','')::numeric, 0), 2),
      coalesce(nullif(item->>'minimum','')::numeric, 0));
    sub := sub + line;
    if coalesce((item->>'taxable')::boolean, false) then taxable := taxable + line; end if;
  end loop;
  if sub <= 0 then return new; end if; -- nothing to bill
  disc := least(sub, greatest(0, coalesce(new.discount, 0)));
  tax := case when sub > 0 then round(greatest(0, taxable - disc * taxable / sub) * coalesce(new.tax_rate, 0) / 100, 2) else 0 end;
  total := sub - disc + tax;
  dep := least(total, greatest(0, coalesce(new.deposit_paid, 0)));
  fully_paid := dep > 0 and dep >= total;
  insert into public.invoices (organization_id, member_id, job_id, estimate_id, title, items, discount, tax_rate,
    subtotal, tax, total, due_date, message, amount_paid, deposit_applied, status, paid_at, paid_method)
  values (new.organization_id, new.member_id, new.id, new.estimate_id, new.title, new.items, disc, coalesce(new.tax_rate, 0),
    sub, tax, total,
    ((now() at time zone 'America/New_York')::date + settings.invoice_due_days),
    settings.invoice_message, dep, dep,
    case when fully_paid then 'paid' else 'draft' end,
    case when fully_paid then now() end,
    case when fully_paid then 'card' end)
  returning id into inv_id;
  -- The deposit payments now belong to this invoice (refunds then reopen it).
  update public.payments set invoice_id = inv_id where job_id = new.id and invoice_id is null;
  select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) into member_name
  from public.members where id = new.member_id;
  if fully_paid then
    perform private.care_admin_notify(
      new.organization_id, 'invoice_ready',
      'Invoice paid by deposit for ' || coalesce(nullif(member_name, ''), 'a customer') || '''s ' || lower(new.title),
      'The job is done and the deposit covered the whole invoice. Nothing to collect.', 'Invoices', new.member_id,
      'invoice_ready:' || inv_id);
  elsif settings.auto_send_invoices then
    begin
      perform net.http_post(
        url := 'https://fnanozxzisjryotyntwl.supabase.co/functions/v1/sales-send',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-rewash-cron-secret', (select secret from public.internal_cron_secrets where key = 'admin_notifications')),
        body := jsonb_build_object('action', 'auto_send_invoice', 'invoice_id', inv_id),
        timeout_milliseconds := 30000);
    exception when others then
      raise warning 'invoice auto-send not queued: %', sqlerrm;
    end;
  else
    perform private.care_admin_notify(
      new.organization_id, 'invoice_ready',
      'Invoice ready for ' || coalesce(nullif(member_name, ''), 'a customer') || '''s ' || lower(new.title),
      case when dep > 0 then 'The job is done. The deposit is already credited. Review the invoice and send it.'
           else 'The job is done. Review the invoice and send it.' end,
      'Invoices', new.member_id,
      'invoice_ready:' || inv_id);
  end if;
  return new;
exception when others then
  raise warning 'invoice not drafted for job %: %', new.id, sqlerrm;
  return new;
end $$;

notify pgrst, 'reload schema';
