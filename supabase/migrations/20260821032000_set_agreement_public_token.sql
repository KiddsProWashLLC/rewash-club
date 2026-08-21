create or replace function public.care_set_agreement_public_token(
  p_agreement_id uuid,
  p_token_hash text,
  p_expires_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.service_agreements
  set public_token_hash = p_token_hash,
      public_token_expires_at = p_expires_at,
      public_token_used_at = null,
      updated_at = now()
  where id = p_agreement_id;
  return found;
end;
$$;

revoke all on function public.care_set_agreement_public_token(uuid,text,timestamptz) from public, anon, authenticated;
grant execute on function public.care_set_agreement_public_token(uuid,text,timestamptz) to service_role;
