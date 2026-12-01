-- B3.2 review correction: preserve existing failure details.
--
-- The B3.2 function overwrote status_error with the incoming value on every
-- accepted 'failed' event. A duplicate/retry failed webhook carrying no
-- usable detail (NULL or empty) would erase a previously stored detail.
--
-- Corrected rule for the failed branch:
--   incoming detail non-empty  -> store the new (refreshed) detail
--   incoming detail NULL/empty -> preserve the existing status_error
--   first transition, no prior -> remains NULL
--
-- Successful transitions still clear status_error to NULL (stale-detail
-- protection) and rejected/regressive events still never reach the UPDATE.
-- Same 3-arg signature -> CREATE OR REPLACE; grants are preserved by replace
-- and re-asserted below for explicitness.

create or replace function public.update_whatsapp_message_status(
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
          then coalesce(
            nullif(left(btrim(coalesce(p_status_error, '')), 500), ''),
            status_error
          )
        else null
      end
  where wa_message_id = p_wa_message_id
    and (
      status = p_status
      or (p_status = 'failed' and status in ('received', 'sent'))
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
