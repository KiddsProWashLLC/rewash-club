-- Trigger-only function: never callable through the Data API.
revoke all on function public.messaging_touch_conversation() from public, anon, authenticated;
