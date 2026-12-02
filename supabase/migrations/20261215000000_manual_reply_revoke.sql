-- P6.1 hardening: manual-reply RPCs are user-scoped (auth.uid() inside);
-- service_role must not hold EXECUTE (inherited via Supabase default grants).

revoke all on function public.conversation_send_context(uuid) from service_role;
revoke all on function public.record_manual_reply(uuid, text, text) from service_role;
