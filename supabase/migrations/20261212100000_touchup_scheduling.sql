-- Touch-up scheduling: the appointment staff book for a touch-up request
-- (arrival window start and end). The technician uses the existing
-- assigned_staff_name column. Members already read their own rows.
alter table public.touchup_requests add column if not exists scheduled_start timestamptz;
alter table public.touchup_requests add column if not exists scheduled_end timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'touchup_requests_schedule_window_check'
  ) then
    alter table public.touchup_requests
      add constraint touchup_requests_schedule_window_check
      check (scheduled_end is null or (scheduled_start is not null and scheduled_end > scheduled_start));
  end if;
end $$;

create index if not exists touchup_requests_scheduled_start_idx
  on public.touchup_requests (scheduled_start)
  where scheduled_start is not null;
