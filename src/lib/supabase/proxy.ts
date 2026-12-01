import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublicEnvIfConfigured } from "@/lib/env";

/**
 * Refreshes the Supabase Auth session on every matched request.
 *
 * Called from `src/proxy.ts` (Next.js 16 proxy convention — the successor of
 * `middleware.ts`). Responsibilities:
 *
 * 1. `supabase.auth.getClaims()` verifies the access token AND refreshes it
 *    when expired. `getClaims()` is used instead of `getSession()` because
 *    `getSession()` trusts the cookie without re-validating the signature.
 * 2. `setAll` copies refreshed cookies onto the request (so Server
 *    Components downstream see the new session) and onto the response (so
 *    the browser stores them), plus the `Cache-Control`/`Expires`/`Pragma`
 *    headers Supabase requires so CDNs never cache an authed response.
 *
 * When Supabase env vars are missing the request passes through untouched,
 * so the app still runs locally before credentials are configured.
 */
export async function updateSession(request: NextRequest) {
  const env = getSupabasePublicEnvIfConfigured();
  if (!env) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          // 1. Let downstream Server Components read the refreshed cookies.
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );

          // 2. Build a fresh response carrying the new cookies + headers.
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
          Object.entries(headers).forEach(([key, value]) =>
            supabaseResponse.headers.set(key, value)
          );
        },
      },
    }
  );

  // IMPORTANT: getClaims() must run before any response is generated, and
  // no code between createServerClient and this call may touch cookies.
  await supabase.auth.getClaims();

  // Return the response built by setAll — an earlier response would not
  // carry the refreshed cookies and the user would be signed out.
  return supabaseResponse;
}
