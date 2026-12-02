-- Phase 8 M1: worker heartbeat — single-row operational liveness marker.
-- service_role-only; authenticated/anon cannot read operational state.

create table public.worker_heartbeat (
  id         int primary key check (id = 1),
  beat_at    timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger worker_heartbeat_set_updated_at
  before update on public.worker_heartbeat
  for each row execute function private.set_updated_at();

insert into public.worker_heartbeat (id) values (1) on conflict (id) do nothing;

alter table public.worker_heartbeat enable row level security;

-- No authenticated policies: deny all direct client access.
revoke all on public.worker_heartbeat from anon, authenticated;
grant select, insert, update on public.worker_heartbeat to service_role;
