/**
 * AI worker core (P4.2/P4.3). Dependency-free orchestration, plain-Node
 * testable. Per job: claim -> context -> prompt build -> generate ->
 * 'generated' (+usage) or fail (retryable-aware). P4.4 seam preserved:
 * this worker never sends and never transitions generated -> completed.
 */

import type { ChatMessage, ChatResult } from "./openrouter.ts";
import { buildChatMessages } from "./prompt.ts";
import { logEvent } from "../log.ts";
import type { BusinessRow, FaqRow, HistoryRow, JobsRpc, ProductRow, SendContext } from "./jobs.ts";
import {
  aiJobBudgetCheck,
  aiJobBusiness,
  aiJobContext,
  aiJobFaqs,
  aiJobHistory,
  aiJobProducts,
  aiJobSendContext,
  claimAiJob,
  claimSendAiJob,
  completeAiJob,
  failAiJob,
  failSendAiJob,
  recordAiReplySent,
} from "./jobs.ts";

export type GenerateFn = (input: {
  messages: ChatMessage[];
  maxTokens?: number;
}) => Promise<ChatResult>;

/** Injectable prompt-context loaders; defaults hit the ai_job_* RPCs. */
export type PromptContextDeps = {
  business: (jobId: string) => Promise<BusinessRow | null>;
  faqs: (jobId: string) => Promise<FaqRow[]>;
  history: (jobId: string, limit?: number) => Promise<HistoryRow[]>;
  /** F-13: active products for the prompt catalog block. */
  products?: (jobId: string) => Promise<ProductRow[]>;
};

export type SendFn = (input: {
  phoneNumberId: string;
  token: string;
  to: string;
  body: string;
}) => Promise<{ ok: true; waMessageId: string } | { ok: false; reason: string; retryable: boolean; message: string }>;

export type WorkerDeps = {
  rpc: JobsRpc;
  generate: GenerateFn;
  /** Max output tokens per reply. Default 500. */
  maxTokens?: number;
  /** History depth for prompt context. Default 10. */
  historyLimit?: number;
  /** Override context loaders (tests); defaults use jobs.ts wrappers. */
  promptContext?: Partial<PromptContextDeps>;
  /** P4.4: outbound sender; when set, runAiWorker also drains 'generated' jobs. */
  send?: SendFn;
  /** Override send-context loader (tests); default uses ai_job_send_context. */
  sendContext?: (jobId: string) => Promise<SendContext | null>;
  /**
   * Phase 8 M4: DB heartbeat — called once per loop tick. Throwing counts
   * toward `heartbeatMaxFailures`; persistent failure is fatal (exit non-zero
   * so Docker restarts the container).
   */
  beat?: () => Promise<void>;
  /** Phase 8 M4: stale-job recovery sweep (requeue_stale_ai_jobs). */
  recover?: () => Promise<unknown>;
};

export type ProcessOutcome =
  | "idle"
  | "generated"
  | "sent"
  | "failed"
  | "requeued"
  | "error";

function defaultPromptContext(rpc: JobsRpc): PromptContextDeps {
  return {
    business: (id) => aiJobBusiness(rpc, id),
    faqs: (id) => aiJobFaqs(rpc, id),
    history: (id, limit) => aiJobHistory(rpc, id, limit),
    products: (id) => aiJobProducts(rpc, id),
  };
}

/** Process at most one claimable job. Safe to call in a loop. */
export async function processNextAiJob(deps: WorkerDeps): Promise<ProcessOutcome> {
  const job = await claimAiJob(deps.rpc);
  if (!job) return "idle";

  const ctx = await aiJobContext(deps.rpc, job.id);
  if (!ctx) {
    await failAiJob(deps.rpc, job.id, "missing_message_context", false);
    return "failed";
  }
  if (ctx.handoff_status === "human") {
    // Human owns the thread — never generate or send an AI reply.
    await failAiJob(deps.rpc, job.id, "handoff_active", false);
    return "failed";
  }

  // F-15: per-business monthly spend gate — checked BEFORE any paid LLM call.
  // NULL (RPC error/unknown job) fails open: a broken check must not block
  // service, and complete_ai_job would fail anyway if the DB is truly down.
  const budget = await aiJobBudgetCheck(deps.rpc, job.id);
  if (budget && !budget.allowed) {
    logEvent("worker", "warn", "ai_budget_exceeded", {
      jobId: job.id,
      spent: budget.spent,
      cap: budget.cap,
    });
    await failAiJob(deps.rpc, job.id, "ai_budget_exceeded", false);
    return "failed";
  }

  const pc = { ...defaultPromptContext(deps.rpc), ...deps.promptContext };
  const [business, faqs, history, products] = await Promise.all([
    pc.business(job.id),
    pc.faqs(job.id),
    pc.history(job.id, deps.historyLimit ?? 10),
    pc.products ? pc.products(job.id) : Promise.resolve([]),
  ]);

  const messages = buildChatMessages({
    businessName: business?.name ?? "the business",
    faqs,
    products: products.map((p) => ({
      name: p.name,
      description: p.description,
      price: p.price,
      currency: p.currency,
    })),
    history: history.map((h) => ({ direction: h.direction, body: h.body })),
    currentMessage: ctx.message_body ?? "",
    currentMessageType: ctx.message_type,
  });

  const gen = await deps.generate({
    messages,
    maxTokens: deps.maxTokens ?? 500,
  });

  if (gen.ok) {
    const usage = gen.usage
      ? {
          promptTokens: gen.usage.promptTokens,
          completionTokens: gen.usage.completionTokens,
          totalTokens: gen.usage.totalTokens,
          cost: gen.usage.cost,
          model: gen.model,
        }
      : undefined;
    const done = await completeAiJob(deps.rpc, job.id, gen.text, usage);
    return done ? "generated" : "error";
  }

  const settled = await failAiJob(deps.rpc, job.id, gen.reason, gen.retryable);
  if (!settled) return "error";
  return gen.retryable && job.attempts < job.max_attempts ? "requeued" : "failed";
}

/**
 * Process one 'generated' job: claim -> send -> record (completed) or
 * fail_send (retryable-aware). NEVER calls the LLM — result_text is reused.
 */
export async function processNextSendJob(
  deps: WorkerDeps & { send: SendFn }
): Promise<ProcessOutcome> {
  const job = await claimSendAiJob(deps.rpc);
  if (!job) return "idle";

  const ctxLoader = deps.sendContext ?? ((id: string) => aiJobSendContext(deps.rpc, id));
  const ctx = await ctxLoader(job.id);
  if (ctx?.handoff_status === "human") {
    await failSendAiJob(deps.rpc, job.id, "handoff_active", false);
    return "failed";
  }
  if (!ctx || !ctx.phone_number_id || !ctx.access_token || !ctx.wa_id || !ctx.result_text) {
    // No active connection/token/recipient — cannot ever succeed; terminal.
    await failSendAiJob(deps.rpc, job.id, "missing_send_context", false);
    return "failed";
  }

  const sent = await deps.send({
    phoneNumberId: ctx.phone_number_id,
    token: ctx.access_token,
    to: ctx.wa_id,
    body: ctx.result_text,
  });

  if (sent.ok) {
    const done = await recordAiReplySent(deps.rpc, job.id, sent.waMessageId);
    return done ? "sent" : "error";
  }

  const settled = await failSendAiJob(deps.rpc, job.id, sent.reason, sent.retryable);
  if (!settled) return "error";
  return sent.retryable && job.send_attempts !== undefined && job.send_attempts < 5 ? "requeued" : "failed";
}

export type WorkerControl = { stop: boolean };

/**
 * Poll loop: claims one job per tick, idles when empty. `control.stop` is set
 * by SIGINT/SIGTERM handlers in the entrypoint; the loop finishes the
 * in-flight job then exits cleanly.
 */
export async function runAiWorker(
  deps: WorkerDeps,
  opts: {
    pollMs?: number;
    control: WorkerControl;
    onOutcome?: (o: ProcessOutcome) => void;
    /** Called when the heartbeat fails `heartbeatMaxFailures` times in a row. */
    onFatal?: (reason: string) => void;
    heartbeatMaxFailures?: number;
    /** Min ms between recover() sweeps. Default 60s. */
    requeueIntervalMs?: number;
  }
): Promise<void> {
  const pollMs = opts.pollMs ?? 5_000;
  const maxBeatFailures = opts.heartbeatMaxFailures ?? 5;
  const requeueIntervalMs = opts.requeueIntervalMs ?? 60_000;
  let beatFailures = 0;
  let lastRecover = 0;
  while (!opts.control.stop) {
    let outcome: ProcessOutcome;
    try {
      outcome = await processNextAiJob(deps);
    } catch {
      outcome = "error"; // never crash the worker on a single job failure
    }
    // If no generation work, try the send queue (P4.4).
    if (outcome === "idle" && deps.send) {
      try {
        outcome = await processNextSendJob(deps as WorkerDeps & { send: SendFn });
      } catch {
        outcome = "error";
      }
    }
    opts.onOutcome?.(outcome);

    // Phase 8 M4: heartbeat — a persistently failing DB means the worker
    // cannot report liveness; treat as unrecoverable and let the caller exit.
    if (deps.beat) {
      try {
        await deps.beat();
        beatFailures = 0;
      } catch {
        beatFailures += 1;
        if (beatFailures >= maxBeatFailures) {
          opts.onFatal?.(`heartbeat failed ${beatFailures} consecutive times`);
          return;
        }
      }
    }

    // Periodic stale-job recovery sweep (crash/hang recovery).
    if (deps.recover && Date.now() - lastRecover >= requeueIntervalMs) {
      lastRecover = Date.now();
      try {
        await deps.recover();
      } catch {
        // recovery sweep failure is non-fatal; next tick retries
      }
    }

    if (outcome === "idle") {
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }
}
