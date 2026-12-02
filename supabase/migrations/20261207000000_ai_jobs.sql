-- P4.2: AI jobs queue — DB-backed job table + lifecycle RPCs.
--
-- Lifecycle: queued -> processing -> generated -> completed | failed
--   queued      : waiting for a worker (run_after backoff honoured)
--   processing  : claimed by a worker (attempts incremented at claim)
--   generated   : LLM reply produced and stored in result_text; awaiting the
--                 P4.4 WhatsApp send step (generated -> completed + sent_at)
--   completed   : reply sent and outbound message persisted (P4.4)
--   failed      : terminal — non-retryable error or attempts exhausted
--
-- Idempotency: unique(message_id) — one AI job per inbound message ever.
-- Tenant isolation: business_id is resolved INSIDE the RPCs from the stored
-- message row; no caller-supplied tenant id is ever trusted.
-- All mutations are service_role-only SECURITY DEFINER functions with an
-- empty search_path; members get SELECT-only via RLS.

create table public.ai_jobs (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses (id) on delete cascade,
  message_id    uuid not null references public.messages (id) on delete cascade,
  status        text not null default 'queued'
                check (status in ('queued','processing','generated','completed','failed')),
  attempts      integer not null default 0 check (attempts >= 0),
  max_attempts  integer not null default 3 check (max_attempts > 0),
  run_after     timestamptz not null default now(),
  result_text   text,
  usage         jsonb,
  last_error    text,
  sent_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (message_id)
);

create index ai_jobs_claim_idx
  on public.ai_jobs (status, run_after);

create trigger ai_jobs_set_updated_at
  before update on public.ai_jobs
  for each row execute function private.set_updated_at();

alter table public.ai_jobs enable row level security;

-- Members can READ job status for their business (same visibility as messages).
create policy ai_jobs_member_select on public.ai_jobs
  for select to authenticated
  using (private.business_role_for(business_id, auth.uid()) is not null);

-- ---------------------------------------------------------------------------
-- enqueue_ai_job — called by the webhook after ingest, keyed by wamid.
-- Resolves message + tenant from the stored row; duplicate deliveries and
-- unknown wamids safely return NULL. Never trusts caller-supplied tenant ids.
-- ---------------------------------------------------------------------------

create or replace function public.enqueue_ai_job(p_wa_message_id text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message_id uuid;
  v_business_id uuid;
  v_job_id uuid;
begin
  if p_wa_message_id is null or btrim(p_wa_message_id) = '' then
    return null;
  end if;

  select id, business_id into v_message_id, v_business_id
  from public.messages
  where wa_message_id = btrim(p_wa_message_id)
    and direction = 'inbound';

  if v_message_id is null then
    return null; -- unknown wamid or outbound row: nothing to answer
  end if;

  insert into public.ai_jobs (business_id, message_id)
  values (v_business_id, v_message_id)
  on conflict (message_id) do nothing
  returning id into v_job_id;

  -- On conflict the existing job id is returned so callers can distinguish
  -- "already queued" from "nothing to do" if needed; NULL only for unknown.
  if v_job_id is null then
    select id into v_job_id from public.ai_jobs where message_id = v_message_id;
  end if;

  return v_job_id;
end;
$$;

revoke all on function public.enqueue_ai_job(text) from public, anon, authenticated;
grant execute on function public.enqueue_ai_job(text) to service_role;

-- ---------------------------------------------------------------------------
-- claim_ai_job — atomically claim the oldest runnable job.
-- FOR UPDATE SKIP LOCKED makes concurrent workers safe; attempts increments
-- at claim time so crashes still count toward max_attempts.
-- ---------------------------------------------------------------------------

create or replace function public.claim_ai_job()
returns setof public.ai_jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  update public.ai_jobs
  set status = 'processing',
      attempts = attempts + 1
  where id = (
    select id from public.ai_jobs
    where status = 'queued' and run_after <= now()
    order by run_after
    limit 1
    for update skip locked
  )
  returning *;
end;
$$;

revoke all on function public.claim_ai_job() from public, anon, authenticated;
grant execute on function public.claim_ai_job() to service_role;

-- ---------------------------------------------------------------------------
-- complete_ai_job — generation succeeded: processing -> generated with the
-- reply text and token/cost usage. P4.4 send step moves generated -> completed.
-- ---------------------------------------------------------------------------

create or replace function public.complete_ai_job(
  p_job_id      uuid,
  p_result_text text,
  p_usage       jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ai_jobs
  set status = 'generated',
      result_text = p_result_text,
      usage = p_usage
  where id = p_job_id and status = 'processing';
end;
$$;

revoke all on function public.complete_ai_job(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.complete_ai_job(uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- fail_ai_job — record a failure and either requeue with bounded exponential
-- backoff or mark terminal 'failed'. last_error stores a safe reason string
-- supplied by the caller (enum-like), never provider bodies or PII.
-- ---------------------------------------------------------------------------

create or replace function public.fail_ai_job(
  p_job_id      uuid,
  p_error       text,
  p_retryable   boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempts integer;
  v_max      integer;
begin
  select attempts, max_attempts into v_attempts, v_max
  from public.ai_jobs
  where id = p_job_id and status = 'processing'
  for update;

  if v_attempts is null then
    return; -- job not in processing (already settled) — safe no-op
  end if;

  if p_retryable and v_attempts < v_max then
    update public.ai_jobs
    set status = 'queued',
        run_after = now() + least(
          interval '10 minutes',
          interval '30 seconds' * power(2, greatest(v_attempts - 1, 0))
        ),
        last_error = left(coalesce(p_error, 'unknown'), 500)
    where id = p_job_id;
  else
    update public.ai_jobs
    set status = 'failed',
        last_error = left(coalesce(p_error, 'unknown'), 500)
    where id = p_job_id;
  end if;
end;
$$;

revoke all on function public.fail_ai_job(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.fail_ai_job(uuid, text, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- requeue_stale_ai_jobs — recover jobs stuck in 'processing' after a worker
-- crash. Returns the number of requeued jobs.
-- ---------------------------------------------------------------------------

create or replace function public.requeue_stale_ai_jobs(
  p_older_than interval default interval '10 minutes'
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.ai_jobs
  set status = 'queued',
      run_after = now()
  where status = 'processing'
    and updated_at < now() - p_older_than;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.requeue_stale_ai_jobs(interval) from public, anon, authenticated;
grant execute on function public.requeue_stale_ai_jobs(interval) to service_role;
