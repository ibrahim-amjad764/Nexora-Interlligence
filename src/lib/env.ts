import { z } from "zod";

/**
 * Public environment variables.
 *
 * Only `NEXT_PUBLIC_` variables are validated here because they are the only
 * ones safe to expose to the browser bundle. Server-only secrets (e.g. a
 * service-role key) must never be added to this schema or prefixed with
 * `NEXT_PUBLIC_`.
 *
 * Validation is intentionally lazy: it runs when `getSupabasePublicEnv()` is
 * called, not at module import time, so `next build` and local development
 * work before real credentials are configured.
 */
const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(
    "NEXT_PUBLIC_SUPABASE_URL must be a valid URL (e.g. https://xyz.supabase.co)"
  ),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z
    .string()
    .min(1, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is required"),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("; ");
}

/**
 * Returns the validated public env vars.
 * Throws a clear configuration error when credentials are missing or invalid.
 */
export function getSupabasePublicEnv(): PublicEnv {
  const parsed = publicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });

  if (!parsed.success) {
    throw new Error(
      `Supabase is not configured. Copy .env.example to .env.local and fill in your project credentials. ${formatIssues(parsed.error)}`
    );
  }

  return parsed.data;
}

/**
 * Non-throwing variant for code paths that must degrade gracefully when
 * credentials are not configured yet (e.g. the session-refresh proxy).
 */
export function getSupabasePublicEnvIfConfigured(): PublicEnv | null {
  try {
    return getSupabasePublicEnv();
  } catch {
    return null;
  }
}
