-- Step 11.5: WhatsApp connection security hardening.
--
-- Fixes the direct-RPC verification bypass: the Step 11
-- create_whatsapp_connection() was executable by `authenticated`, letting any
-- owner/admin register an arbitrary phone_number_id WITHOUT the Meta Graph API
-- verification gate planned for Step 13. This migration:
--   1. Adds private.business_role_for() — role lookup by explicit user id
--      (auth.uid() is NULL under service_role).
--   2. DROPS the old 6-arg creation function entirely.
--   3. Creates a new 7-arg creation function executable ONLY by service_role.
--      The trusted server path (Step 13 server action) independently verifies
--      auth + membership + owner/admin role + Meta credentials before calling
--      it with the service-role client; the function re-verifies the creator's
--      role via business_role_for as defense in depth.
--   4. Restricts set_whatsapp_connection_status() to degraded states only
--      (disconnected/error) — tenants can never self-activate.
--   5. Adds activate_whatsapp_connection(phone_number_id) — service_role-only,
--      row-locked, idempotent pending->active transition for the Step 14
--      verified webhook path.
--
-- ROLLBACK NOTES (do NOT run blindly in production):
--   * NEVER restore EXECUTE on the old 6-arg create_whatsapp_connection for
--     PUBLIC, anon, or authenticated — that reintroduces the verification
--     bypass this migration closes.
--   * If the old signature must be restored temporarily, keep API-role
--     EXECUTE revoked (service_role at most) or prefer a forward corrective
--     migration instead of reversing security hardening.
--   * Rollback of new objects: DROP FUNCTION
--     public.activate_whatsapp_connection(text);
--     DROP FUNCTION private.business_role_for(uuid, uuid);
--     and CREATE OR REPLACE set_whatsapp_connection_status with the prior
--     4-status body (see 20261201000000_whatsapp_foundation.sql).

-- ---------------------------------------------------------------------------
-- 1. private.business_role_for — role lookup for an explicit user id
-- ---------------------------------------------------------------------------
-- Same semantics as private.business_role() but takes the user id directly,
-- because auth.uid() is NULL when called under service_role.

create or replace function private.business_role_for(
  p_business_id uuid,
  p_user_id     uuid
)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.role
  from public.business_members m
  where m.business_id = p_business_id
    and m.user_id = p_user_id
  limit 1;
$$;

revoke all on function private.business_role_for(uuid, uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Drop the bypass: old authenticated-callable creation function
-- ---------------------------------------------------------------------------

drop function public.create_whatsapp_connection(uuid, text, text, text, text, timestamptz);

-- ---------------------------------------------------------------------------
-- 3. New service_role-only creation function (7 args, corrected order:
--    required p_created_by BEFORE defaulted p_token_expires_at)
-- ---------------------------------------------------------------------------

create or replace function public.create_whatsapp_connection(
  p_business_id          uuid,
  p_waba_id              text,
  p_phone_number_id      text,
  p_display_phone_number text,
  p_access_token         text,
  p_created_by           uuid,
  p_token_expires_at     timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role       text;
  v_secret_id  uuid;
  v_conn_id    uuid;
  v_waba       text := btrim(p_waba_id);
  v_pnid       text := btrim(p_phone_number_id);
  v_display    text := btrim(p_display_phone_number);
begin
  -- ---- Validation first: nothing is written on invalid input (22023) ----
  if p_business_id is null then
    raise exception 'business_id is required' using errcode = '22023';
  end if;

  if v_waba is null or char_length(v_waba) = 0 or char_length(v_waba) > 64 then
    raise exception 'waba_id is required (max 64 chars)' using errcode = '22023';
  end if;

  if v_pnid is null or char_length(v_pnid) = 0 or char_length(v_pnid) > 64 then
    raise exception 'phone_number_id is required (max 64 chars)' using errcode = '22023';
  end if;

  if v_display is null or char_length(v_display) = 0 then
    raise exception 'display_phone_number is required' using errcode = '22023';
  end if;

  -- Token: reject null/blank, but store the ORIGINAL value verbatim in Vault.
  if p_access_token is null or btrim(p_access_token) = '' then
    raise exception 'access token must not be empty' using errcode = '22023';
  end if;

  if p_created_by is null then
    raise exception 'created_by user id is required' using errcode = '22023';
  end if;

  -- ---- Authorization: creator must be owner/admin of the business ----
  v_role := private.business_role_for(p_business_id, p_created_by);
  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'Only owners and admins can manage WhatsApp connections'
      using errcode = '42501';
  end if;

  -- ---- Atomic write: Vault secret + connection row (same transaction) ----
  v_secret_id := vault.create_secret(
    p_access_token,
    'whatsapp-token:' || v_pnid,
    'WhatsApp Cloud API access token for phone_number_id ' || v_pnid
  );

  insert into public.whatsapp_connections (
    business_id, waba_id, phone_number_id, display_phone_number,
    status, access_token_secret_id, token_expires_at, created_by
  ) values (
    p_business_id, v_waba, v_pnid, v_display,
    'pending', v_secret_id, p_token_expires_at, p_created_by
  )
  returning id into v_conn_id;

  return v_conn_id;
end;
$$;

revoke all on function public.create_whatsapp_connection(uuid, text, text, text, text, uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.create_whatsapp_connection(uuid, text, text, text, text, uuid, timestamptz)
  to service_role;

-- ---------------------------------------------------------------------------
-- 4. set_whatsapp_connection_status — tenants may only DEGRADE status
-- ---------------------------------------------------------------------------
-- 'active'/'pending' are now rejected: activation is reserved for the
-- trusted service_role path (activate_whatsapp_connection / Step 14 Meta
-- verification). authenticated EXECUTE grant is preserved.

create or replace function public.set_whatsapp_connection_status(
  p_connection_id uuid,
  p_status        text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id uuid;
  v_role        text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  -- Tenant-initiated transitions are limited to degraded states.
  if p_status not in ('disconnected', 'error') then
    raise exception 'Tenants can only set status to disconnected or error'
      using errcode = '22023';
  end if;

  select business_id into v_business_id
  from public.whatsapp_connections
  where id = p_connection_id;

  if v_business_id is null then
    raise exception 'Connection not found' using errcode = 'P0002';
  end if;

  v_role := private.business_role(v_business_id);
  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'Only owners and admins can manage WhatsApp connections'
      using errcode = '42501';
  end if;

  update public.whatsapp_connections
  set status = p_status
  where id = p_connection_id;
end;
$$;

-- Grants intentionally unchanged (CREATE OR REPLACE preserves them):
-- authenticated keeps EXECUTE; public/anon remain revoked.

-- ---------------------------------------------------------------------------
-- 5. activate_whatsapp_connection — trusted pending->active transition
-- ---------------------------------------------------------------------------
-- Called by the Step 14 webhook path (service_role) when a valid signed
-- inbound message arrives for a registered phone_number_id. Row-locked so
-- concurrent activations and disconnect/removal serialize safely.

create or replace function public.activate_whatsapp_connection(
  p_phone_number_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid;
  v_status text;
begin
  if p_phone_number_id is null or btrim(p_phone_number_id) = '' then
    return false;
  end if;

  select id, status into v_id, v_status
  from public.whatsapp_connections
  where phone_number_id = btrim(p_phone_number_id)
  for update;

  if v_id is null then
    return false;  -- unknown phone number: activation impossible
  end if;

  if v_status = 'active' then
    return true;   -- idempotent no-op
  end if;

  if v_status = 'pending' then
    update public.whatsapp_connections
    set status = 'active'
    where id = v_id;
    return true;
  end if;

  -- disconnected/error: owner-degraded states are never revived by traffic.
  return false;
end;
$$;

revoke all on function public.activate_whatsapp_connection(text)
  from public, anon, authenticated;
grant execute on function public.activate_whatsapp_connection(text)
  to service_role;
