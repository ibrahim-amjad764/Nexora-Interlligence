-- P4.4: outbound send lifecycle for ai_jobs 'generated' -> 'completed'.
-- Adds send-attempt tracking + lease, and four service_role-only RPCs.
-- Send is at-least-once: a crash between Meta send and record_ai_reply_sent
-- may resend (documented limitation; wamid unique keeps rows deduped).

alter table public.ai_jobs
  add column send_attempts integer not null default 0 check (send_attempts >= 0),
  add column send_run_after timestamptz not null default now();

create index ai_jobs_send_idx
  on public.ai_jobs (status, send_run_after);

-- ---------------------------------------------------------------------------
-- ai_job_send_context — everything the sender needs, resolved strictly from
-- DB rows for this job: tenant, conversation, recipient wa_id, active
-- connection's phone_number_id, Vault token, and the stored reply text.
-- ---------------------------------------------------------------------------

create or replace function public.ai_job_send_context(p_job_id uuid)
returns table (
  business_id      uuid,
  conversation_id  uuid,
  wa_id            text,
  phone_number_id  text,
  access_token     text,
  result_text      text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  select j.business_id,
         m.conversation_id,
         c.wa_id,
         wc.phone_number_id,
         private.get_whatsapp_access_token(wc.id),
         j.result_text
  from public.ai_jobs j
  join public.messages m on m.id = j.message_id
  join public.conversations cv on cv.id = m.conversation_id
  join public.whatsapp_contacts c on c.id = cv.contact_id
  join public.whatsapp_connections wc
    on wc.business_id = j.business_id and wc.status = 'active'
  where j.id = p_job_id
    and j.status = 'generated';
end;
$$;

revoke all on function public.ai_job_send_context(uuid) from public, anon, authenticated;
grant execute on function public.ai_job_send_context(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- claim_send_ai_job — atomically claim one 'generated' job whose send lease
-- has expired. Increments send_attempts and sets a 2-minute lease so a
-- second worker cannot pick the same in-flight send.
-- ---------------------------------------------------------------------------

create or replace function public.claim_send_ai_job()
returns setof public.ai_jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  update public.ai_jobs
  set send_attempts = send_attempts + 1,
      send_run_after = now() + interval '2 minutes'
  where id = (
    select id from public.ai_jobs
    where status = 'generated' and send_run_after <= now()
    order by send_run_after
    limit 1
    for update skip locked
  )
  returning *;
end;
$$;

revoke all on function public.claim_send_ai_job() from public, anon, authenticated;
grant execute on function public.claim_send_ai_job() to service_role;

-- ---------------------------------------------------------------------------
-- record_ai_reply_sent — atomically persist the outbound message row AND
-- mark the job completed. wamid conflict -> still completes the job (replay
-- safety: a retried RPC after a partial failure cannot duplicate the row).
-- ---------------------------------------------------------------------------

create or replace function public.record_ai_reply_sent(
  p_job_id uuid,
  p_wamid  text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id uuid;
  v_conversation_id uuid;
  v_result_text text;
begin
  select j.business_id, m.conversation_id, j.result_text
    into v_business_id, v_conversation_id, v_result_text
  from public.ai_jobs j
  join public.messages m on m.id = j.message_id
  where j.id = p_job_id and j.status = 'generated';

  if v_business_id is null then
    return; -- not in generated state — safe no-op
  end if;

  insert into public.messages
    (business_id, conversation_id, direction, wa_message_id, type, body, status, meta_timestamp)
  values
    (v_business_id, v_conversation_id, 'outbound', btrim(p_wamid), 'text',
     v_result_text, 'sent', now())
  on conflict (wa_message_id) do nothing;

  update public.ai_jobs
  set status = 'completed',
      sent_at = coalesce(sent_at, now())
  where id = p_job_id;
end;
$$;

revoke all on function public.record_ai_reply_sent(uuid, text) from public, anon, authenticated;
grant execute on function public.record_ai_reply_sent(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- fail_send_ai_job — retryable send failures requeue with bounded backoff
-- (stays 'generated'; LLM is never re-run). Non-retryable or exhausted ->
-- terminal 'failed' + safe last_error.
-- ---------------------------------------------------------------------------

create or replace function public.fail_send_ai_job(
  p_job_id    uuid,
  p_error     text,
  p_retryable boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempts integer;
begin
  select send_attempts into v_attempts
  from public.ai_jobs
  where id = p_job_id and status = 'generated'
  for update;

  if v_attempts is null then
    return;
  end if;

  if p_retryable and v_attempts < 5 then
    update public.ai_jobs
    set send_run_after = now() + least(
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

revoke all on function public.fail_send_ai_job(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.fail_send_ai_job(uuid, text, boolean) to service_role;
