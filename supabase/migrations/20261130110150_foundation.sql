-- Phase 1 foundation: businesses, business_members, business_settings
-- with RLS-based tenant isolation and a secure business-creation function.

-- ---------------------------------------------------------------------------
-- Private schema for security-definer helpers.
-- Not exposed through the Data API (api.schemas only lists public/graphql_public).
-- ---------------------------------------------------------------------------
create schema if not exists private;

revoke all on schema private from public, anon, authenticated;
-- Policies and triggers run as the calling role, so they need USAGE on the
-- schema even though the schema itself is not exposed through the Data API.
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.businesses (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(btrim(name)) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.business_members (
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        text not null check (role in ('owner', 'admin', 'member')),
  created_at  timestamptz not null default now(),
  primary key (business_id, user_id)
);

create index business_members_user_id_idx on public.business_members (user_id);

create table public.business_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  timezone    text not null default 'UTC',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger businesses_set_updated_at
  before update on public.businesses
  for each row execute function private.set_updated_at();

create trigger business_settings_set_updated_at
  before update on public.business_settings
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- Membership helpers (SECURITY DEFINER -> bypass RLS, no recursive policies)
-- They only ever reveal the *caller's own* membership/role for a business,
-- so they are safe to expose to authenticated users.
-- ---------------------------------------------------------------------------

create or replace function private.is_business_member(p_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.business_members m
    where m.business_id = p_business_id
      and m.user_id = auth.uid()
  );
$$;

create or replace function private.business_role(p_business_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.role
  from public.business_members m
  where m.business_id = p_business_id
    and m.user_id = auth.uid()
  limit 1;
$$;

revoke all on function private.is_business_member(uuid) from public, anon;
revoke all on function private.business_role(uuid) from public, anon;
grant execute on function private.is_business_member(uuid) to authenticated;
grant execute on function private.business_role(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.businesses enable row level security;
alter table public.business_members enable row level security;
alter table public.business_settings enable row level security;

-- businesses: members read; owners/admins update. No direct insert/delete.
create policy "businesses_select_member"
  on public.businesses for select to authenticated
  using (private.is_business_member(id));

create policy "businesses_update_owner_admin"
  on public.businesses for update to authenticated
  using (private.business_role(id) in ('owner', 'admin'))
  with check (private.business_role(id) in ('owner', 'admin'));

-- business_members: members read membership rows of their own businesses.
-- No insert/update/delete policies -> members cannot self-assign roles.
create policy "business_members_select_member"
  on public.business_members for select to authenticated
  using (private.is_business_member(business_id));

-- business_settings: members read; owners/admins update. No insert/delete.
create policy "business_settings_select_member"
  on public.business_settings for select to authenticated
  using (private.is_business_member(business_id));

create policy "business_settings_update_owner_admin"
  on public.business_settings for update to authenticated
  using (private.business_role(business_id) in ('owner', 'admin'))
  with check (private.business_role(business_id) in ('owner', 'admin'));

-- ---------------------------------------------------------------------------
-- Table privileges (explicit; RLS still gates every row)
-- ---------------------------------------------------------------------------

revoke all on public.businesses from anon, authenticated;
revoke all on public.business_members from anon, authenticated;
revoke all on public.business_settings from anon, authenticated;

-- Column-level UPDATE grants: owners/admins may only change `name` and
-- `timezone`. id/created_at/business_id can never be rewritten by a tenant.
grant select on public.businesses to authenticated;
grant update (name) on public.businesses to authenticated;
grant select on public.business_members to authenticated;
grant select on public.business_settings to authenticated;
grant update (timezone) on public.business_settings to authenticated;

-- service_role keeps full access for administrative/server-side operations.
grant all on public.businesses to service_role;
grant all on public.business_members to service_role;
grant all on public.business_settings to service_role;

-- ---------------------------------------------------------------------------
-- Secure business creation
-- ---------------------------------------------------------------------------
-- The ONLY way to create a business. Runs as the function owner so it can
-- insert into tables where the caller has no INSERT privilege, but derives
-- the owner exclusively from auth.uid() — never from client input.

create or replace function public.create_business(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id      uuid := auth.uid();
  v_business_id  uuid;
  v_clean_name   text := btrim(p_name);
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if v_clean_name is null
     or char_length(v_clean_name) = 0
     or char_length(v_clean_name) > 120 then
    raise exception 'Business name must be between 1 and 120 characters'
      using errcode = '22023';
  end if;

  insert into public.businesses (name)
  values (v_clean_name)
  returning id into v_business_id;

  insert into public.business_members (business_id, user_id, role)
  values (v_business_id, v_user_id, 'owner');

  insert into public.business_settings (business_id)
  values (v_business_id);

  return v_business_id;
end;
$$;

revoke all on function public.create_business(text) from public, anon;
grant execute on function public.create_business(text) to authenticated;
