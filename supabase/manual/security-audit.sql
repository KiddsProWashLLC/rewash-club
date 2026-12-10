-- Read-only security check of the live database. Changes nothing.
-- Run in the Supabase SQL editor and share the results (they contain table and
-- policy names only, no customer data).
--
-- 1. Tables anyone could reach through the API without row level security.
--    Every row here is a problem: anon/authenticated can read or write all rows.
select 'NO RLS' as finding, c.relname as table_name,
       has_table_privilege('anon', c.oid, 'select') as anon_can_select,
       has_table_privilege('authenticated', c.oid, 'select') as authed_can_select
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
  and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select')
    or has_table_privilege('anon', c.oid, 'insert') or has_table_privilege('authenticated', c.oid, 'insert')
    or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('authenticated', c.oid, 'update'))
order by 2;

-- 2. Policies that let logged-out visitors (anon / public) in, or that allow
--    every row ("true"). Each needs a good reason (e.g. a public referral form).
select 'OPEN POLICY' as finding, tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and ('anon' = any(roles) or 'public' = any(roles)
       or coalesce(qual, '') in ('true', '(true)') or coalesce(with_check, '') in ('true', '(true)'))
order by tablename, policyname;

-- 3. Policies that trust user_metadata. Users can edit their own
--    user_metadata, so it must never decide access (app_metadata is safe).
select 'USER_METADATA IN POLICY' as finding, tablename, policyname, qual, with_check
from pg_policies
where schemaname = 'public'
  and (coalesce(qual, '') ilike '%user_metadata%' or coalesce(with_check, '') ilike '%user_metadata%');

-- 4. SECURITY DEFINER functions logged-out visitors can call through /rpc.
select 'ANON CAN CALL DEFINER FUNCTION' as finding, p.proname, pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef
  and has_function_privilege('anon', p.oid, 'execute')
order by 2;

-- 5. Storage buckets that are public (anyone with a file URL can download).
select 'PUBLIC BUCKET' as finding, id, name from storage.buckets where public;

-- 6. Every table with RLS on and how many policies it has (0 = locked to the
--    service role only, which is fine for server-only tables).
select 'RLS SUMMARY' as finding, c.relname as table_name, c.relrowsecurity as rls_on,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p')
order by 2;
