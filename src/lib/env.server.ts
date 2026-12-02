import { z } from "zod";

/**
 * Server-only environment variables.
 *
 * These MUST NEVER be prefixed with `NEXT_PUBLIC_` and must never be imported
 * into client components. They are validated lazily (at first use) so builds
 * and pages that do not need them keep working without credentials.
 */
const serverEnvSchema = z.object({
  // Supabase service-role key — bypasses RLS. Server-side webhook/admin paths
  // only. The publishable key is the only credential safe for browsers.
  SUPABASE_SERVICE_ROLE_KEY: z
    .string()
    .min(1, "SUPABASE_SERVICE_ROLE_KEY is required for server-side admin access"),

  // Meta app secret — used ONLY to verify X-Hub-Signature-256 on webhooks.
  META_APP_SECRET: z.string().min(1, "META_APP_SECRET is required for webhook signature verification"),

  // Shared secret Meta echoes back during webhook verification (GET).
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(1, "META_WEBHOOK_VERIFY_TOKEN is required"),

  // Pinned Meta Graph API version for server-side verification calls.
  META_GRAPH_API_VERSION: z.string().min(1).optional(),

  // Our Meta app id — required to prove submitted tokens belong to THIS app
  // via debug_token, and to subscribe WABAs to our webhook endpoint.
  META_APP_ID: z.string().min(1).optional(),

  // OpenRouter AI gateway (Phase 4). Server-only; AI features fail closed
  // when OPENROUTER_API_KEY is unset. Empty strings are normalized to
  // undefined in getServerEnv so "" never acts as a valid key.
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  OPENROUTER_MODEL: z.string().min(1).optional(),
  OPENROUTER_FALLBACK_MODEL: z.string().min(1).optional(),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function getServerEnv(): ServerEnv {
  const parsed = serverEnvSchema.safeParse({
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    META_APP_SECRET: process.env.META_APP_SECRET,
    META_WEBHOOK_VERIFY_TOKEN: process.env.META_WEBHOOK_VERIFY_TOKEN,
    META_GRAPH_API_VERSION: process.env.META_GRAPH_API_VERSION,
    META_APP_ID: process.env.META_APP_ID,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || undefined,
    OPENROUTER_MODEL: process.env.OPENROUTER_MODEL || undefined,
    OPENROUTER_FALLBACK_MODEL: process.env.OPENROUTER_FALLBACK_MODEL || undefined,
  });

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Server environment is not configured. ${issues}`);
  }

  return parsed.data;
}
