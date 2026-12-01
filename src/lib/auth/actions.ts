"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/**
 * Signs the user out and clears the auth cookies through Supabase's own
 * cookie handling, then sends them to /login.
 *
 * Server Actions can write cookies, so `signOut()` correctly expires the
 * session cookies on the response.
 */
export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
