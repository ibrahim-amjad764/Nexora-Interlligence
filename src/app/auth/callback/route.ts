import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSafeRedirectPath } from "@/lib/auth/redirect";

/**
 * Supabase Auth email callback (PKCE flow).
 *
 * Email confirmation / magic-link redirects land here with a `code` query
 * param. We exchange it for a session — this writes the auth cookies via the
 * server client — then send the user to the validated `next` path (default
 * /dashboard). Arbitrary redirect targets are rejected by
 * `getSafeRedirectPath`, preventing open redirects.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = getSafeRedirectPath(searchParams.get("next"));

  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=missing_code`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    return NextResponse.redirect(`${origin}/login?error=auth_callback`);
  }

  return NextResponse.redirect(`${origin}${next}`);
}
