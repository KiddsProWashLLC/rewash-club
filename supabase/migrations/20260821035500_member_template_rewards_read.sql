create policy organization_templates_member_select
on public.organization_templates
for select
to authenticated
using (
  exists (
    select 1
    from public.members m
    where m.organization_id = organization_templates.organization_id
      and m.auth_user_id = (select auth.uid())
      and m.status = 'active'
  )
);
