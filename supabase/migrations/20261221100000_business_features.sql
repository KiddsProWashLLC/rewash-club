-- What each company sells and which screens it hides from the admin menu.
--
--   offers_plans     sells recurring service plans (Members, Agreements, Visits…)
--   offers_one_time  sells one-time jobs (Customers, Estimates, Jobs, Invoices)
--   hidden_screens   menu screens this company chose to hide (e.g. {'Home Health'})
--
-- Existing companies keep everything on. Admins change it in
-- Settings > What you sell. Safe to run more than once.

alter table public.organizations
  add column if not exists offers_plans boolean not null default true,
  add column if not exists offers_one_time boolean not null default true,
  add column if not exists hidden_screens text[] not null default '{}';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'organizations_sells_something') then
    alter table public.organizations
      add constraint organizations_sells_something check (offers_plans or offers_one_time);
  end if;
end $$;
