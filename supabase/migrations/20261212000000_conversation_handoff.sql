-- P5.1: conversation handoff — 'ai' (assistant replies) vs 'human' (agent owns
-- thread; AI must not auto-reply). Additive columns + role-checked RPC +
-- enqueue/context guards.

alter table public.conversations
  add column handoff_status text not null default 'ai'
    check (handoff_status in ('ai', 'human')),
  add column handoff_updated_at timestamptz,
  add column handoff_by uuid references auth.users (id) on delete set null;

-- ---------------------------------------------------------------------------
-- set_conversation_handoff — owner/admin only. auth.uid() is the actor;
-- p_status is validated against the check constraint.
-- ---------------------------------------------------------------------------

create or replace function public.set_conversation_handoff(
  p_conversation_id uuid,
  p_status          text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_status not in ('ai', 'human') then
    raise exception 'Invalid handoff status' using errcode = '22023';
  end if;

  select business_id into v_business_id
  from public.conversations
  where id = p_conversation_id;

  if v_business_id is null then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;

  if private.business_role(v_business_id) not in ('owner', 'admin') then
    raise exception 'Owner or admin role required' using errcode = '42501';
  end if;

  update public.conversations
  set handoff_status = p_status,
      handoff_updated_at = now(),
      handoff_by = auth.uid()
  where id = p_conversation_id;
end;
$$;

revoke all on function public.set_conversation_handoff(uuid, text) from public, anon;
grant execute on function public.set_conversation_handoff(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- enqueue_ai_job — skip jobs for conversations currently handled by a human.
-- Returns NULL for handed-off threads (same safe no-op contract as unknown
-- wamid); the next inbound after resume re-enqueues normally.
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
  v_conversation_id uuid;
  v_handoff text;
  v_job_id uuid;
begin
  if p_wa_message_id is null or btrim(p_wa_message_id) = '' then
    return null;
  end if;

  select m.id, m.business_id, m.conversation_id, cv.handoff_status
    into v_message_id, v_business_id, v_conversation_id, v_handoff
  from public.messages m
  join public.conversations cv on cv.id = m.conversation_id
  where m.wa_message_id = btrim(p_wa_message_id)
    and m.direction = 'inbound';

  if v_message_id is null or v_handoff = 'human' then
    return null; -- unknown wamid, outbound row, or human-handled thread
  end if;

  insert into public.ai_jobs (business_id, message_id)
  values (v_business_id, v_message_id)
  on conflict (message_id) do nothing
  returning id into v_job_id;

  if v_job_id is null then
    select id into v_job_id from public.ai_jobs where message_id = v_message_id;
  end if;

  return v_job_id;
end;
$$;

revoke all on function public.enqueue_ai_job(text) from public, anon, authenticated;
grant execute on function public.enqueue_ai_job(text) to service_role;

-- ---------------------------------------------------------------------------
-- ai_job_context — expose handoff_status so the worker can skip generation.
-- Return type changes -> drop + recreate (append-only migration).
-- ---------------------------------------------------------------------------

drop function public.ai_job_context(uuid);

create function public.ai_job_context(p_job_id uuid)
returns table (
  message_body    text,
  message_type    text,
  wa_id           text,
  profile_name    text,
  handoff_status  text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  select m.body, m.type, c.wa_id, c.profile_name, cv.handoff_status
  from public.ai_jobs j
  join public.messages m on m.id = j.message_id
  join public.conversations cv on cv.id = m.conversation_id
  join public.whatsapp_contacts c on c.id = cv.contact_id
  where j.id = p_job_id;
end;
$$;

revoke all on function public.ai_job_context(uuid) from public, anon, authenticated;
grant execute on function public.ai_job_context(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- ai_job_send_context — expose handoff_status so in-flight 'generated' jobs
-- are not sent once a human takes over the thread.
-- ---------------------------------------------------------------------------

drop function public.ai_job_send_context(uuid);

create function public.ai_job_send_context(p_job_id uuid)
returns table (
  business_id      uuid,
  conversation_id  uuid,
  wa_id            text,
  phone_number_id  text,
  access_token     text,
  result_text      text,
  handoff_status   text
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
         j.result_text,
         cv.handoff_status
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
