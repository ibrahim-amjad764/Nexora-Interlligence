import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

/**
 * Next.js 16 Proxy (formerly middleware.ts).
 *
 * Runs on every matched request to keep the Supabase Auth session fresh.
 * No redirects or authorization checks happen here yet — those belong to a
 * later phase.
 */
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Skip Next.js internals and static assets so the proxy only runs on
     * routes that can actually carry a session.
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
