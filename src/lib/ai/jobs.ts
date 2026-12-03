/**
 * AI jobs queue — DI-friendly wrappers over the ai_jobs RPCs.
 * No runtime imports; plain-Node testable like connect.ts/lifecycle.ts.
 * All functions take an injected rpc caller; the worker/server wiring
 * supplies the real service-role client. No secrets or PII are logged.
 */

export type AiJobStatus =
  | "queued"
  | "processing"
  | "generated"
  | "completed"
  | "failed";

export type AiJob = {
  id: string;
  business_id: string;
  message_id: string;
  status: AiJobStatus;
  attempts: number;
  max_attempts: number;
  run_after: string;
  result_text: string | null;
  usage: unknown;
  last_error: string | null;
  sent_at: string | null;
  send_attempts?: number;
  send_run_after?: string;
};

export type AiJobContext = {
  message_body: string | null;
  message_type: string | null;
  wa_id: string | null;
  profile_name: string | null;
  handoff_status?: string | null;
};

export type JobsRpcResult = {
  data?: unknown;
  error?: { code?: string; message?: string } | null;
};

export type JobsRpc = (
  fn: string,
  args: Record<string, unknown>
) => Promise<JobsRpcResult>;

export type EnqueueResult =
  | { ok: true; jobId: string | null } // null = unknown wamid (safe no-op)
  | { ok: false; error: string };

export async function enqueueAiJob(
  rpc: JobsRpc,
  waMessageId: string
): Promise<EnqueueResult> {
  const { data, error } = await rpc("enqueue_ai_job", {
    p_wa_message_id: waMessageId,
  });
  if (error) return { ok: false, error: error.message ?? "enqueue failed" };
  return { ok: true, jobId: typeof data === "string" ? data : null };
}

/** Claims the oldest runnable job; returns null when the queue is empty. */
export async function claimAiJob(rpc: JobsRpc): Promise<AiJob | null> {
  const { data, error } = await rpc("claim_ai_job", {});
  if (error || !Array.isArray(data) || data.length === 0) return null;
  return data[0] as AiJob;
}

export async function aiJobContext(
  rpc: JobsRpc,
  jobId: string
): Promise<AiJobContext | null> {
  const { data, error } = await rpc("ai_job_context", { p_job_id: jobId });
  if (error || !Array.isArray(data) || data.length === 0) return null;
  return data[0] as AiJobContext;
}

export async function completeAiJob(
  rpc: JobsRpc,
  jobId: string,
  resultText: string,
  usage: Record<string, unknown> | undefined
): Promise<boolean> {
  const { error } = await rpc("complete_ai_job", {
    p_job_id: jobId,
    p_result_text: resultText,
    p_usage: usage ?? null,
  });
  return !error;
}

export async function failAiJob(
  rpc: JobsRpc,
  jobId: string,
  errorReason: string,
  retryable: boolean
): Promise<boolean> {
  const { error } = await rpc("fail_ai_job", {
    p_job_id: jobId,
    p_error: errorReason.slice(0, 500),
    p_retryable: retryable,
  });
  return !error;
}

/** Requeue jobs stuck in 'processing' (worker crash recovery). */
export async function requeueStaleAiJobs(
  rpc: JobsRpc,
  olderThan = "10 minutes"
): Promise<number> {
  const { data, error } = await rpc("requeue_stale_ai_jobs", {
    p_older_than: olderThan,
  });
  if (error || typeof data !== "number") return 0;
  return data;
}

export type FaqRow = { question: string; answer: string };
export type ProductRow = {
  name: string;
  description: string | null;
  price: number | string | null;
  currency: string;
};
export type BudgetCheck = { allowed: boolean; spent: number; cap: number | null };
export type HistoryRow = { direction: string; body: string | null; created_at: string };
export type BusinessRow = { business_id: string; name: string };

export async function aiJobFaqs(rpc: JobsRpc, jobId: string): Promise<FaqRow[]> {
  const { data, error } = await rpc("ai_job_faqs", { p_job_id: jobId });
  if (error || !Array.isArray(data)) return [];
  return data as FaqRow[];
}

/** Active products for the job's business (F-13), bounded by SQL limit. */
export async function aiJobProducts(rpc: JobsRpc, jobId: string): Promise<ProductRow[]> {
  const { data, error } = await rpc("ai_job_products", { p_job_id: jobId });
  if (error || !Array.isArray(data)) return [];
  return data as ProductRow[];
}

/**
 * Per-business monthly spend gate (F-15). Fail-open on RPC error is NOT
 * acceptable for cost control — callers should treat an error result as
 * "cannot verify" and decide conservatively.
 */
export async function aiJobBudgetCheck(rpc: JobsRpc, jobId: string): Promise<BudgetCheck | null> {
  const { data, error } = await rpc("ai_job_budget_check", { p_job_id: jobId });
  if (error || !Array.isArray(data) || data.length === 0) return null;
  const row = data[0] as { allowed: boolean; spent: number | string; cap: number | string | null };
  return {
    allowed: row.allowed === true,
    spent: Number(row.spent) || 0,
    cap: row.cap === null || row.cap === undefined ? null : Number(row.cap),
  };
}

export async function aiJobHistory(rpc: JobsRpc, jobId: string, limit = 10): Promise<HistoryRow[]> {
  const { data, error } = await rpc("ai_job_history", { p_job_id: jobId, p_limit: limit });
  if (error || !Array.isArray(data)) return [];
  return data as HistoryRow[];
}

export async function aiJobBusiness(rpc: JobsRpc, jobId: string): Promise<BusinessRow | null> {
  const { data, error } = await rpc("ai_job_business", { p_job_id: jobId });
  if (error || !Array.isArray(data) || data.length === 0) return null;
  return data[0] as BusinessRow;
}

export type SendContext = {
  business_id: string;
  conversation_id: string;
  wa_id: string;
  phone_number_id: string;
  access_token: string | null;
  result_text: string | null;
  handoff_status?: string | null;
};

export async function claimSendAiJob(rpc: JobsRpc): Promise<AiJob | null> {
  const { data, error } = await rpc("claim_send_ai_job", {});
  if (error || !Array.isArray(data) || data.length === 0) return null;
  return data[0] as AiJob;
}

export async function aiJobSendContext(rpc: JobsRpc, jobId: string): Promise<SendContext | null> {
  const { data, error } = await rpc("ai_job_send_context", { p_job_id: jobId });
  if (error || !Array.isArray(data) || data.length === 0) return null;
  return data[0] as SendContext;
}

export async function recordAiReplySent(rpc: JobsRpc, jobId: string, wamid: string): Promise<boolean> {
  const { error } = await rpc("record_ai_reply_sent", { p_job_id: jobId, p_wamid: wamid });
  return !error;
}

export async function failSendAiJob(rpc: JobsRpc, jobId: string, errorReason: string, retryable: boolean): Promise<boolean> {
  const { error } = await rpc("fail_send_ai_job", {
    p_job_id: jobId,
    p_error: errorReason.slice(0, 500),
    p_retryable: retryable,
  });
  return !error;
}
