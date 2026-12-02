-- P6.1: manual agent reply — owner/admin send a WhatsApp text from the inbox.
-- Two authenticated-executable RPCs; tenant + role verified inside from
-- auth.uid(). Tokens resolved from Vault server-side only.

-- ---------------------------------------------------------------------------
-- conversation_send_context — everything the sender needs for a manual reply.
-- ---------------------------------------------------------------------------

create or replace function public.conversation_send_context(p_conversation_id uuid)
returns table (
  business_id     uuid,
  wa_id           text,
  phone_number_id text,
  access_token    text,
  handoff_status  text
)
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

  select public.conversations.business_id into v_business_id
  from public.conversations
  where id = p_conversation_id;

  if v_business_id is null then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;

  if private.business_role(v_business_id) not in ('owner', 'admin') then
    raise exception 'Owner or admin role required' using errcode = '42501';
  end if;

  return query
  select cv.business_id,
         c.wa_id,
         wc.phone_number_id,
         private.get_whatsapp_access_token(wc.id),
         cv.handoff_status
  from public.conversations cv
  join public.whatsapp_contacts c
    on c.business_id = cv.business_id and c.id = cv.contact_id
  join public.whatsapp_connections wc
    on wc.business_id = cv.business_id and wc.status = 'active'
  where cv.id = p_conversation_id;
end;
$$;

revoke all on function public.conversation_send_context(uuid) from public, anon;
grant execute on function public.conversation_send_context(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- record_manual_reply — atomically persist the outbound message and hand the
-- conversation to 'human' (agent is now handling the thread). wamid conflict
-- is a safe no-op for the message row; handoff still applies.
-- ---------------------------------------------------------------------------

create or replace function public.record_manual_reply(
  p_conversation_id uuid,
  p_wamid          text,
  p_body           text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id uuid;
  v_contact_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_wamid is null or btrim(p_wamid) = '' or p_body is null or btrim(p_body) = '' then
    raise exception 'Invalid reply' using errcode = '22023';
  end if;

  select business_id, contact_id into v_business_id, v_contact_id
  from public.conversations
  where id = p_conversation_id;

  if v_business_id is null then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;

  if private.business_role(v_business_id) not in ('owner', 'admin') then
    raise exception 'Owner or admin role required' using errcode = '42501';
  end if;

  insert into public.messages
    (business_id, conversation_id, direction, wa_message_id, type, body, status, meta_timestamp)
  values
    (v_business_id, p_conversation_id, 'outbound', btrim(p_wamid), 'text',
     p_body, 'sent', now())
  on conflict (wa_message_id) do nothing;

  update public.conversations
  set handoff_status = 'human',
      handoff_updated_at = now(),
      handoff_by = auth.uid(),
      last_message_at = now(),
      last_message_preview = left(p_body, 280)
  where id = p_conversation_id;
end;
$$;

revoke all on function public.record_manual_reply(uuid, text, text) from public, anon;
grant execute on function public.record_manual_reply(uuid, text, text) to authenticated;
