drop policy if exists service_movement_staff_insert
  on public.service_movement_history;

create policy service_movement_staff_insert
on public.service_movement_history
for insert
to authenticated
with check (
  exists (
    select 1
    from public.members m
    join public.visits source_visit
      on source_visit.id = service_movement_history.from_visit_id
     and source_visit.member_id = m.id
    join public.visits target_visit
      on target_visit.id = service_movement_history.to_visit_id
     and target_visit.member_id = m.id
    join public.visit_services moved_service
      on moved_service.id = service_movement_history.visit_service_id
     and moved_service.visit_id = target_visit.id
    where m.id = service_movement_history.member_id
      and m.organization_id = service_movement_history.organization_id
      and public.can_manage_member(m.id)
  )
);
