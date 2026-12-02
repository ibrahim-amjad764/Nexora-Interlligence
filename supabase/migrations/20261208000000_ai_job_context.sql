-- P4.2 support: expose the minimal customer context a worker needs to build
-- an AI prompt for a claimed job. Service_role-only; returns only the fields
-- required for prompt construction — never tokens or secrets.

create or replace function public.ai_job_context(p_job_id uuid)
returns table (
  message_body    text,
  message_type    text,
  wa_id           text,
  profile_name    text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  select m.body, m.type, c.wa_id, c.profile_name
  from public.ai_jobs j
  join public.messages m on m.id = j.message_id
  join public.conversations cv on cv.id = m.conversation_id
  join public.whatsapp_contacts c on c.id = cv.contact_id
  where j.id = p_job_id;
end;
$$;

revoke all on function public.ai_job_context(uuid) from public, anon, authenticated;
grant execute on function public.ai_job_context(uuid) to service_role;
