-- Step B2.3: pending-only connection deletion for safe subscription retry.
--
-- delete_pending_whatsapp_connection(connection_id) removes a connection row
-- and its Vault secret ONLY while status = 'pending', atomically under a row
-- lock. This closes the race where a webhook activation (which also locks the
-- row FOR UPDATE) could flip pending -> active between an app-level status
-- check and an unrestricted delete_whatsapp_connection call.
--
-- Lock ordering: whichever transaction acquires the row lock first wins.
--   * activate first  -> status becomes 'active' -> this function returns false.
--   * delete first    -> row gone -> activate_whatsapp_connection returns false.
--
-- remove_whatsapp_connection() is intentionally unchanged: owners/admins may
-- still delete connections in ANY status explicitly.

create or replace function public.delete_pending_whatsapp_connection(
  p_connection_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id uuid;
  v_secret_id   uuid;
  v_status      text;
  v_role        text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  select business_id, access_token_secret_id, status
    into v_business_id, v_secret_id, v_status
  from public.whatsapp_connections
  where id = p_connection_id
  for update;

  if v_business_id is null then
    return false;  -- no such connection
  end if;

  v_role := private.business_role(v_business_id);
  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'Only owners and admins can manage WhatsApp connections'
      using errcode = '42501';
  end if;

  -- Never delete a connection that has left the pending state. The row lock
  -- serializes this check against concurrent activation.
  if v_status is distinct from 'pending' then
    return false;
  end if;

  if v_secret_id is not null then
    delete from vault.secrets where id = v_secret_id;
  end if;

  delete from public.whatsapp_connections where id = p_connection_id;
  return true;
end;
$$;

revoke all on function public.delete_pending_whatsapp_connection(uuid)
  from public, anon;
grant execute on function public.delete_pending_whatsapp_connection(uuid)
  to authenticated;
