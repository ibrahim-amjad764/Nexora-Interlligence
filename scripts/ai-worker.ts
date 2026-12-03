/**
 * AI worker entrypoint — P4.2.
 * Run: npm run worker   (node --experimental-strip-types)
 *
 * Uses RELATIVE imports with explicit .ts extensions — the `@/` tsconfig
 * alias is not resolvable under Node's type stripping.
 */
import { createClient } from "@supabase/supabase-js";
import { getSupabasePublicEnv } from "../src/lib/env.ts";
import { getServerEnv } from "../src/lib/env.server.ts";
import { generateChatCompletion } from "../src/lib/ai/openrouter.ts";
import { sendWhatsAppText } from "../src/lib/whatsapp/send.ts";
import { runAiWorker } from "../src/lib/ai/worker.ts";
import { requeueStaleAiJobs, type JobsRpc } from "../src/lib/ai/jobs.ts";
import { logEvent } from "../src/lib/log.ts";

const env = getServerEnv();
const pub = getSupabasePublicEnv();

if (!env.OPENROUTER_API_KEY) {
  logEvent("worker", "error", "missing_openrouter_key");
  process.exit(1);
}

const supabase = createClient(pub.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const rpc: JobsRpc = async (fn, args) => {
  const { data, error } = await supabase.rpc(fn, args);
  return { data, error };
};

// Phase 8 M4: unrecoverable failures must exit non-zero so Docker's
// restart: unless-stopped recovers the container.
for (const evt of ["uncaughtException", "unhandledRejection"] as const) {
  process.on(evt, (err) => {
    logEvent("worker", "error", evt, { message: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  });
}

const control = { stop: false };
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    logEvent("worker", "info", "shutdown_signal", { signal: sig });
    control.stop = true;
    // Bounded shutdown: Docker stop_grace_period is 30s; force-exit at 25s.
    setTimeout(() => process.exit(0), 25_000).unref();
  });
}

logEvent("worker", "info", "started");
let fatal = false;
await runAiWorker(
  {
    rpc,
    beat: async () => {
      const { error } = await supabase
        .from("worker_heartbeat")
        .upsert({ id: 1, beat_at: new Date().toISOString() });
      if (error) throw new Error(`heartbeat upsert failed: ${error.message}`);
    },
    recover: () => requeueStaleAiJobs(rpc),
    send: ({ phoneNumberId, token, to, body }) =>
      sendWhatsAppText({ phoneNumberId, token, to, body }),
    generate: ({ messages, maxTokens }) =>
      generateChatCompletion(
        { messages, maxTokens },
        {
          apiKey: env.OPENROUTER_API_KEY!,
          model: env.OPENROUTER_MODEL,
          fallbackModel: env.OPENROUTER_FALLBACK_MODEL,
        }
      ),
  },
  {
    control,
    onFatal: (reason) => {
      fatal = true;
      logEvent("worker", "error", "fatal", { reason });
    },
    onOutcome: (o) => {
      if (o !== "idle") logEvent("worker", "info", "job_outcome", { outcome: o });
    },
  }
);
logEvent("worker", "info", "stopped", { fatal });
process.exit(fatal ? 1 : 0);
