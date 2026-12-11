-- Touch-ups run like jobs: On my way, Start work, Complete.
--
-- The touch-up status check was created in the Supabase dashboard (it is not
-- in this repo) and only allowed the request statuses, so "on_the_way" and
-- "in_progress" failed with a check-constraint error. This replaces every
-- check on touchup_requests that mentions status with one that allows the
-- full list the app uses. Safe to run more than once.
begin;

do $$
declare c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.touchup_requests'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%status%'
  loop
    execute format('alter table public.touchup_requests drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.touchup_requests
  add constraint touchup_requests_status_check
  check (status in (
    'received', 'reviewing', 'approved', 'scheduled', 'on_the_way', 'in_progress',
    'completed', 'declined', 'cancelled', 'paid_service_recommended'
  )) not valid; -- not valid: old rows with an unexpected status don't block it

commit;
