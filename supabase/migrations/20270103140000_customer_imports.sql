-- Customer imports: one row per spreadsheet a company imports into Customers,
-- with the customers it added (so the import can be undone) and the people
-- already on file it filled in. Staff-only. Safe to run more than once.

begin;

create table if not exists public.customer_imports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  file_name text,
  created_by_name text,
  created_at timestamptz not null default now(),
  added_ids uuid[] not null default '{}',
  updated_ids uuid[] not null default '{}',
  counts jsonb not null default '{}'::jsonb,
  undone_at timestamptz,
  undone_count integer
);

create index if not exists customer_imports_org_idx on public.customer_imports (organization_id, created_at desc);

alter table public.customer_imports enable row level security;

drop policy if exists customer_imports_staff on public.customer_imports;
create policy customer_imports_staff on public.customer_imports
  for all to authenticated
  using (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner())
  with check (private.has_organization_role(organization_id, array['owner','admin','staff']) or private.is_platform_owner());

grant select, insert, update, delete on public.customer_imports to authenticated;

commit;
