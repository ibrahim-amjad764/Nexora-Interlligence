-- P6.1 fix: conversation_send_context had an ambiguous `business_id`
-- reference (RETURNS TABLE OUT param vs unqualified column). Re-create with
-- schema-qualified column reference. Append-only correction.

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
