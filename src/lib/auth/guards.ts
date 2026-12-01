import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/**
 * Server-side auth guard. Verifies the session with `getClaims()` (signed,
 * refresh-aware — never `getSession()`) and redirects unauthenticated users
 * to /login. Returns the per-request server client for reuse.
 */
export async function requireAuth() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) {
    redirect("/login");
  }
  return supabase;
}
