import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabasePublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";

/**
 * Service-role Supabase client for trusted server-side paths only
 * (webhook ingestion, future admin operations).
 *
 * Bypasses RLS — never import this into client components or expose it to
 * the browser. All tenant scoping must be enforced by the SECURITY DEFINER
 * RPC functions it calls (e.g. ingest_whatsapp_message resolves business_id
 * from the registered phone_number_id).
 */
export function createAdminClient(): SupabaseClient {
  const publicEnv = getSupabasePublicEnv();
  const serverEnv = getServerEnv();

  return createClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, serverEnv.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
