-- B3.2: WhatsApp message-status ordering + failure details.
--
-- 1. messages.status_error — nullable, bounded failure detail captured from
--    Meta's status-event errors[] payload (validated/sanitized app-side).
--
-- 2. update_whatsapp_message_status gains p_status_error and enforces the
--    transition rules ATOMICALLY inside the UPDATE's WHERE clause (no
--    read-then-write race):
--
--      received(0) < sent(1) < delivered(2) < read(3)   -- successful path
--      failed — terminal alternative:
--        may replace received/sent only
--        never overwritten by any later event
--        repeated failed events refresh the detail (idempotent)
--
--    Same-status repeats are idempotent no-ops (they may refresh a failed
--    detail). 'failed' is NOT a rank — it is handled by explicit branches so
--    it can never be treated as "higher" or "lower" than the success path.
--
--    Signature changes (text,text) -> (text,text,text default null); the old
--    overload is dropped and grants re-applied. 2-arg callers keep working.

alter table public.messages
  add column if not exists status_error text
  check (status_error is null or char_length(status_error) <= 500);

drop function public.update_whatsapp_message_status(text, text);

create function public.update_whatsapp_message_status(
  p_wa_message_id text,
  p_status        text,
  p_status_error  text default null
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
  set status = p_status,
      status_error = case
        when p_status = 'failed'
          then nullif(left(btrim(coalesce(p_status_error, '')), 500), '')
        else null
      end
  where wa_message_id = p_wa_message_id
    and (
      -- Idempotent repeat of the same status (also refreshes a failed detail).
      status = p_status
      -- failed may only replace a not-yet-delivered message.
      or (p_status = 'failed' and status in ('received', 'sent'))
      -- Successful statuses must strictly advance; failed is terminal and
      -- can never be overwritten by the success path.
      or (
        p_status in ('sent', 'delivered', 'read')
        and status <> 'failed'
        and case status
              when 'received'  then 0
              when 'sent'      then 1
              when 'delivered' then 2
              when 'read'      then 3
              else -1
            end
          < case p_status
              when 'sent'      then 1
              when 'delivered' then 2
              when 'read'      then 3
              else -1
            end
      )
    );

  return found;
end;
$$;

revoke all on function public.update_whatsapp_message_status(text, text, text)
  from public, anon, authenticated;
grant execute on function public.update_whatsapp_message_status(text, text, text)
  to service_role;
