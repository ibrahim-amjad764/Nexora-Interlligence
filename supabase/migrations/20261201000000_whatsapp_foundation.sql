-- Phase 2 Step 11: WhatsApp Cloud API foundation.
-- Four tenant-scoped tables, composite business-level foreign keys, RLS,
-- Vault-backed access-token storage and narrowly-privileged write functions.
--
-- Trust boundaries:
--   * authenticated users may only READ tenant rows and manage connections
--     through the SECURITY DEFINER functions below (owner/admin only).
--   * Webhook ingestion runs through service_role-only functions so the
--     public webhook route never gets raw table writes.
--   * Access tokens live in Supabase Vault; only the secret UUID is stored
--     in whatsapp_connections.access_token_secret_id. Decryption is exposed
--     through a service_role-only function and is never reachable from
--     browser-facing roles.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.whatsapp_connections (
  id                    uuid primary key default gen_random_uuid(),
  business_id           uuid not null references public.businesses (id) on delete cascade,
  waba_id               text not null check (char_length(btrim(waba_id)) between 1 and 64),
  phone_number_id       text not null unique
                        check (char_length(btrim(phone_number_id)) between 1 and 64),
  display_phone_number  text,
  status                text not null default 'pending'
                        check (status in ('pending', 'active', 'disconnected', 'error')),
  access_token_secret_id uuid references vault.secrets (id) on delete set null,
  token_expires_at      timestamptz,
  created_by            uuid not null references auth.users (id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create index whatsapp_connections_business_id_idx
  on public.whatsapp_connections (business_id);

create table public.whatsapp_contacts (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null references public.businesses (id) on delete cascade,
  wa_id           text not null check (char_length(btrim(wa_id)) between 1 and 32),
  profile_name    text,
  last_message_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (business_id, wa_id),
  -- Required so conversations can FK on (business_id, contact_id) and prove
  -- the contact belongs to the same tenant.
  unique (business_id, id)
);

create index whatsapp_contacts_business_last_msg_idx
  on public.whatsapp_contacts (business_id, last_message_at desc);

create table public.conversations (
  id                   uuid primary key default gen_random_uuid(),
  business_id          uuid not null references public.businesses (id) on delete cascade,
  contact_id           uuid not null,
  status               text not null default 'open'
                       check (status in ('open', 'closed', 'archived')),
  last_message_at      timestamptz,
  last_message_preview text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  -- One conversation thread per contact per business.
  unique (business_id, contact_id),
  unique (business_id, id),
  -- Composite FK: the contact MUST belong to the same business.
  foreign key (business_id, contact_id)
    references public.whatsapp_contacts (business_id, id)
    on delete cascade
);

create index conversations_business_last_msg_idx
  on public.conversations (business_id, last_message_at desc);

create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null references public.businesses (id) on delete cascade,
  conversation_id uuid not null,
  direction       text not null check (direction in ('inbound', 'outbound')),
  -- Meta's wamid. Globally unique; NULL allowed for outbound rows that have
  -- not yet received a wamid back from the API.
  wa_message_id   text unique
                  check (wa_message_id is null or char_length(wa_message_id) > 0),
  type            text not null check (char_length(btrim(type)) between 1 and 32),
  body            text,
  status          text not null default 'received'
                  check (status in ('received', 'sent', 'delivered', 'read', 'failed')),
  meta_timestamp  timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- Composite FK: the conversation MUST belong to the same business.
  foreign key (business_id, conversation_id)
    references public.conversations (business_id, id)
    on delete cascade
);

create index messages_conversation_ts_idx
  on public.messages (conversation_id, meta_timestamp);

create index messages_business_ts_idx
  on public.messages (business_id, created_at desc);

-- ---------------------------------------------------------------------------
-- updated_at maintenance (reuses private.set_updated_at from the foundation)
-- ---------------------------------------------------------------------------

create trigger whatsapp_connections_set_updated_at
  before update on public.whatsapp_connections
  for each row execute function private.set_updated_at();

create trigger whatsapp_contacts_set_updated_at
  before update on public.whatsapp_contacts
  for each row execute function private.set_updated_at();

create trigger conversations_set_updated_at
  before update on public.conversations
  for each row execute function private.set_updated_at();

create trigger messages_set_updated_at
  before update on public.messages
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.whatsapp_connections enable row level security;
alter table public.whatsapp_contacts enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

-- Members of a business can read its WhatsApp data.
create policy "whatsapp_connections_select_member"
  on public.whatsapp_connections for select to authenticated
  using (private.is_business_member(business_id));

create policy "whatsapp_contacts_select_member"
  on public.whatsapp_contacts for select to authenticated
  using (private.is_business_member(business_id));

create policy "conversations_select_member"
  on public.conversations for select to authenticated
  using (private.is_business_member(business_id));

create policy "messages_select_member"
  on public.messages for select to authenticated
  using (private.is_business_member(business_id));

-- NO insert/update/delete policies for authenticated on any of the four
-- tables. All writes go through the narrowly-privileged SECURITY DEFINER
-- functions below, which enforce owner/admin role checks or run only for
-- service_role. This prevents tenants from bypassing Vault token handling or
-- forging conversation/message rows.

-- ---------------------------------------------------------------------------
-- Table privileges
-- ---------------------------------------------------------------------------

revoke all on public.whatsapp_connections from anon, authenticated;
revoke all on public.whatsapp_contacts from anon, authenticated;
revoke all on public.conversations from anon, authenticated;
revoke all on public.messages from anon, authenticated;

grant select on public.whatsapp_connections to authenticated;
grant select on public.whatsapp_contacts to authenticated;
grant select on public.conversations to authenticated;
grant select on public.messages to authenticated;

grant all on public.whatsapp_connections to service_role;
grant all on public.whatsapp_contacts to service_role;
grant all on public.conversations to service_role;
grant all on public.messages to service_role;

-- ---------------------------------------------------------------------------
-- Connection management (authenticated, owner/admin only)
-- ---------------------------------------------------------------------------

-- Creates a WhatsApp connection AND its Vault secret atomically.
-- The decrypted token is never stored in the table — only the vault UUID.
create or replace function public.create_whatsapp_connection(
  p_business_id          uuid,
  p_waba_id              text,
  p_phone_number_id      text,
  p_display_phone_number text,
  p_access_token         text,
  p_token_expires_at     timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id    uuid := auth.uid();
  v_role       text;
  v_secret_id  uuid;
  v_conn_id    uuid;
  v_waba       text := btrim(p_waba_id);
  v_pnid       text := btrim(p_phone_number_id);
  v_token      text := btrim(p_access_token);
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  v_role := private.business_role(p_business_id);
  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'Only owners and admins can manage WhatsApp connections'
      using errcode = '42501';
  end if;

  if char_length(v_waba) = 0 or char_length(v_waba) > 64
     or char_length(v_pnid) = 0 or char_length(v_pnid) > 64 then
    raise exception 'waba_id and phone_number_id are required (max 64 chars)'
      using errcode = '22023';
  end if;

  if char_length(v_token) = 0 then
    raise exception 'access token must not be empty' using errcode = '22023';
  end if;

  v_secret_id := vault.create_secret(
    v_token,
    'whatsapp-token:' || v_pnid,
    'WhatsApp Cloud API access token for phone_number_id ' || v_pnid
  );

  insert into public.whatsapp_connections (
    business_id, waba_id, phone_number_id, display_phone_number,
    status, access_token_secret_id, token_expires_at, created_by
  ) values (
    p_business_id, v_waba, v_pnid, nullif(btrim(p_display_phone_number), ''),
    'pending', v_secret_id, p_token_expires_at, v_user_id
  )
  returning id into v_conn_id;

  return v_conn_id;
end;
$$;

revoke all on function public.create_whatsapp_connection(uuid, text, text, text, text, timestamptz)
  from public, anon;
grant execute on function public.create_whatsapp_connection(uuid, text, text, text, text, timestamptz)
  to authenticated;

-- Removes a connection and its Vault secret. Owner/admin of that business only.
create or replace function public.remove_whatsapp_connection(p_connection_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id uuid;
  v_secret_id   uuid;
  v_role        text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  select business_id, access_token_secret_id
    into v_business_id, v_secret_id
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

  if v_secret_id is not null then
    delete from vault.secrets where id = v_secret_id;
  end if;

  delete from public.whatsapp_connections where id = p_connection_id;
end;
$$;

revoke all on function public.remove_whatsapp_connection(uuid) from public, anon;
grant execute on function public.remove_whatsapp_connection(uuid) to authenticated;

-- Lets an owner/admin mark their own connection active/disconnected/error.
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

  if p_status not in ('pending', 'active', 'disconnected', 'error') then
    raise exception 'Invalid connection status' using errcode = '22023';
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

revoke all on function public.set_whatsapp_connection_status(uuid, text)
  from public, anon;
grant execute on function public.set_whatsapp_connection_status(uuid, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Token decryption — service_role ONLY
-- ---------------------------------------------------------------------------
-- The ONLY path that ever returns a decrypted WhatsApp access token.
-- Executable exclusively by service_role (webhook/API server paths); browser
-- roles (anon/authenticated) cannot call it, and vault.decrypted_secrets is
-- not granted to them either.

create or replace function private.get_whatsapp_access_token(p_connection_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select ds.decrypted_secret
  from public.whatsapp_connections c
  join vault.decrypted_secrets ds on ds.id = c.access_token_secret_id
  where c.id = p_connection_id;
$$;

revoke all on function private.get_whatsapp_access_token(uuid)
  from public, anon, authenticated;
grant execute on function private.get_whatsapp_access_token(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Webhook ingestion — service_role ONLY
-- ---------------------------------------------------------------------------
-- Called by the webhook route handler with the service-role client. Validates
-- nothing about users (there are none) but enforces the tenant boundary by
-- resolving business_id exclusively from the registered phone_number_id and
-- relying on composite FKs. Idempotent on wa_message_id.

create or replace function public.ingest_whatsapp_message(
  p_phone_number_id text,
  p_wa_id           text,
  p_profile_name    text,
  p_wa_message_id   text,
  p_type            text,
  p_body            text,
  p_direction       text default 'inbound',
  p_status          text default 'received',
  p_meta_timestamp  timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id     uuid;
  v_contact_id      uuid;
  v_conversation_id uuid;
  v_message_id      uuid;
begin
  -- Resolve tenant from the registered phone number. Unknown or inactive
  -- numbers are acknowledged-but-dropped (returns null).
  select business_id into v_business_id
  from public.whatsapp_connections
  where phone_number_id = btrim(p_phone_number_id)
    and status = 'active';

  if v_business_id is null then
    return null;
  end if;

  if p_direction not in ('inbound', 'outbound') then
    raise exception 'Invalid direction' using errcode = '22023';
  end if;

  if p_status not in ('received', 'sent', 'delivered', 'read', 'failed') then
    raise exception 'Invalid message status' using errcode = '22023';
  end if;

  -- Upsert contact (one row per wa_id per business).
  insert into public.whatsapp_contacts
    (business_id, wa_id, profile_name, last_message_at)
  values
    (v_business_id, btrim(p_wa_id), nullif(btrim(p_profile_name), ''), p_meta_timestamp)
  on conflict (business_id, wa_id) do update
    set profile_name    = coalesce(excluded.profile_name, whatsapp_contacts.profile_name),
        last_message_at = greatest(
          coalesce(whatsapp_contacts.last_message_at, '-infinity'::timestamptz),
          coalesce(excluded.last_message_at, '-infinity'::timestamptz))
  returning id into v_contact_id;

  -- Upsert conversation (one thread per contact per business).
  insert into public.conversations
    (business_id, contact_id, last_message_at, last_message_preview)
  values
    (v_business_id, v_contact_id, p_meta_timestamp, left(coalesce(p_body, ''), 280))
  on conflict (business_id, contact_id) do update
    set last_message_at      = excluded.last_message_at,
        last_message_preview = excluded.last_message_preview,
        status               = case
          when conversations.status = 'closed' then 'open'
          else conversations.status
        end
  returning id into v_conversation_id;

  -- Insert message; duplicate wamid -> no-op (idempotent replay).
  insert into public.messages
    (business_id, conversation_id, direction, wa_message_id, type, body, status, meta_timestamp)
  values
    (v_business_id, v_conversation_id, p_direction, p_wa_message_id, p_type, p_body, p_status, p_meta_timestamp)
  on conflict (wa_message_id) do nothing
  returning id into v_message_id;

  return v_message_id;
end;
$$;

revoke all on function public.ingest_whatsapp_message(text, text, text, text, text, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.ingest_whatsapp_message(text, text, text, text, text, text, text, text, timestamptz)
  to service_role;

-- Applies a delivery/read status update keyed by wamid (status webhooks).
create or replace function public.update_whatsapp_message_status(
  p_wa_message_id text,
  p_status        text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status not in ('sent', 'delivered', 'read', 'failed') then
    raise exception 'Invalid message status' using errcode = '22023';
  end if;

  update public.messages
  set status = p_status
  where wa_message_id = p_wa_message_id;

  return found;
end;
$$;

revoke all on function public.update_whatsapp_message_status(text, text)
  from public, anon, authenticated;
grant execute on function public.update_whatsapp_message_status(text, text)
  to service_role;
