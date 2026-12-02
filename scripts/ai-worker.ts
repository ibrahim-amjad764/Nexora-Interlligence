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
import type { JobsRpc } from "../src/lib/ai/jobs.ts";

const env = getServerEnv();
const pub = getSupabasePublicEnv();

if (!env.OPENROUTER_API_KEY) {
  console.error("[ai-worker] OPENROUTER_API_KEY is not configured — exiting.");
  process.exit(1);
}

const supabase = createClient(pub.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const rpc: JobsRpc = async (fn, args) => {
  const { data, error } = await supabase.rpc(fn, args);
  return { data, error };
};

const control = { stop: false };
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    console.log(`[ai-worker] ${sig} received — finishing in-flight job`);
    control.stop = true;
  });
}

console.log("[ai-worker] started");
await runAiWorker(
  {
    rpc,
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
    onOutcome: (o) => {
      if (o !== "idle") console.log(`[ai-worker] outcome: ${o}`);
    },
  }
);
console.log("[ai-worker] stopped");
