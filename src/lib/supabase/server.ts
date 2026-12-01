import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabasePublicEnv } from "@/lib/env";

/**
 * Supabase client for Server Components, Server Actions and Route Handlers.
 *
 * A fresh client is created per call because each request carries its own
 * cookies — a shared/global client would leak sessions between users.
 *
 * Cookie writes (`setAll`) only succeed inside Route Handlers and Server
 * Actions. In Server Components the write throws, which we swallow on
 * purpose: session refresh is handled centrally by `src/proxy.ts`, which can
 * write cookies to the response.
 */
export async function createClient() {
  const cookieStore = await cookies();
  const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY } =
    getSupabasePublicEnv();

  return createServerClient(
    NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from a Server Component — cookies cannot be written
            // there. Safe to ignore: src/proxy.ts refreshes the session and
            // writes the cookies on the response for every request.
          }
        },
      },
    }
  );
}
