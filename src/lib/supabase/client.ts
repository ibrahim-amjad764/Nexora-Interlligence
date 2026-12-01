"use client";

import { createBrowserClient } from "@supabase/ssr";
import { getSupabasePublicEnv } from "@/lib/env";

/**
 * Supabase client for Client Components (browser).
 *
 * `createBrowserClient` uses a singleton internally, so calling this
 * function multiple times returns the same underlying client. It stores the
 * session in cookies via `document.cookie` so the server can read it too.
 *
 * Throws a clear configuration error if Supabase env vars are missing —
 * call this only inside event handlers/effects, never at module top level.
 */
export function createClient() {
  const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY } =
    getSupabasePublicEnv();

  return createBrowserClient(
    NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  );
}
