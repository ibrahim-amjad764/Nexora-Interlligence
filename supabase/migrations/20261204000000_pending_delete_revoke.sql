-- B2.3.2 permission hardening: the intended contract for
-- public.delete_pending_whatsapp_connection(uuid) is authenticated-only
-- execution. Supabase default privileges auto-granted EXECUTE to
-- service_role at function creation; revoke it explicitly. service_role
-- was never exploitable (auth.uid() is NULL under service_role, so the
-- function raised 28000 before any work), but the grant deviates from
-- the contract.
--
-- Existing permissions are preserved:
--   authenticated : EXECUTE allowed
--   anon          : EXECUTE denied (already)
--   PUBLIC        : EXECUTE denied (already)
-- This migration does not touch any other function or permission.

revoke execute on function public.delete_pending_whatsapp_connection(uuid)
  from service_role;
