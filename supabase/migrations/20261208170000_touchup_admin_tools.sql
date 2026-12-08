-- Touch-up admin tools: who is assigned, an update the member can read, and a
-- price when the request is turned into a paid service recommendation.
-- Admin override of the monthly benefit uses the existing consumes_benefit flag.
alter table public.touchup_requests add column if not exists assigned_staff_name text;
alter table public.touchup_requests add column if not exists member_note text;
alter table public.touchup_requests add column if not exists recommended_price numeric(10,2)
  check (recommended_price is null or recommended_price >= 0);
