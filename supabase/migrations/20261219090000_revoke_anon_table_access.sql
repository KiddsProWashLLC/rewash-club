-- Logged-out visitors never read tables directly (public pages go through
-- edge functions and a few RPCs), so take away the default table grants.
-- RLS already returned nothing to anon; this is defense in depth.
do $$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r','p') loop
    execute format('revoke all on public.%I from anon', t.relname);
  end loop;
end $$;
revoke execute on function public.care_verify_referral(uuid) from anon, public;
alter default privileges in schema public revoke all on tables from anon;
