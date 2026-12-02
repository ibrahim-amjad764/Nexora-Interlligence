/**
 * OpenRouter chat-completions client (Phase 4 P4.1).
 *
 * Mirrors meta.ts conventions:
 *  - Native fetch only — no SDK dependency.
 *  - fetchImpl injectable for plain-Node unit tests.
 *  - API key travels ONLY in the Authorization header — never in URLs,
 *    bodies, logs, or error strings.
 *  - Fixed endpoint host/path — response-supplied URLs are never followed.
 *  - No automatic retries: transient classifications set retryable=true for
 *    the future ai_jobs worker to decide; this function never loops.
 */

export const OPENROUTER_ENDPOINT =
  "https://openrouter.ai/api/v1/chat/completions";
export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-4o-mini";
export const DEFAULT_TIMEOUT_MS = 30_000;

export type ChatRole = "system" | "user" | "assistant";
export type ChatMessage = { role: ChatRole; content: string };

export type OpenRouterUsage = {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  /** USD cost reported when `usage.include` is requested. */
  cost?: number;
};

export type ChatOk = {
  ok: true;
  text: string;
  usage?: OpenRouterUsage;
  model?: string;
  finishReason?: string | null;
};

export type ChatFailReason =
  | "bad_request"
  | "invalid_key"
  | "payment_required"
  | "forbidden"
  | "rate_limited"
  | "provider_error"
  | "timeout"
  | "network_error"
  | "invalid_response";

export type ChatFail = {
  ok: false;
  reason: ChatFailReason;
  retryable: boolean;
  /** Safe, non-leaking message — never contains the API key or payload. */
  message: string;
};

export type ChatResult = ChatOk | ChatFail;

export const CHAT_FAILURE_MESSAGES: Record<ChatFailReason, string> = {
  bad_request: "The AI request was rejected as invalid.",
  invalid_key: "The AI provider rejected the configured API key.",
  payment_required: "The AI provider account has insufficient credits.",
  forbidden: "The AI provider denied access to this model.",
  rate_limited: "The AI provider is rate limiting requests.",
  provider_error: "The AI provider returned a server error.",
  timeout: "The AI provider did not respond in time.",
  network_error: "Could not reach the AI provider.",
  invalid_response: "The AI provider returned an unexpected response.",
};

const RETRYABLE: ReadonlySet<ChatFailReason> = new Set([
  "timeout",
  "rate_limited",
  "provider_error",
  "network_error",
  "invalid_response",
]);

export type ChatOptions = {
  apiKey: string;
  /** Primary model — falls back to DEFAULT_OPENROUTER_MODEL. */
  model?: string;
  /** Optional fallback model appended to OpenRouter `models[]`. */
  fallbackModel?: string;
  /** Request timeout in ms. Default 30_000. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export type ChatInput = {
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
};

function fail(reason: ChatFailReason): ChatFail {
  return {
    ok: false,
    reason,
    retryable: RETRYABLE.has(reason),
    message: CHAT_FAILURE_MESSAGES[reason],
  };
}

/** Map an HTTP status (or embedded error code) to a safe failure reason. */
function classifyStatus(status: number): ChatFailReason {
  if (status === 400) return "bad_request";
  if (status === 401) return "invalid_key";
  if (status === 402) return "payment_required";
  if (status === 403) return "forbidden";
  if (status === 408) return "timeout";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "provider_error";
  return "invalid_response";
}

function classifyErrorCode(code: unknown): ChatFailReason {
  const n = typeof code === "number" ? code : Number(code);
  if (Number.isFinite(n)) return classifyStatus(n);
  return "invalid_response";
}

function extractUsage(json: unknown): OpenRouterUsage | undefined {
  const u = (json as { usage?: Record<string, unknown> } | null)?.usage;
  if (!u || typeof u !== "object") return undefined;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const usage: OpenRouterUsage = {
    promptTokens: num(u.prompt_tokens),
    completionTokens: num(u.completion_tokens),
    totalTokens: num(u.total_tokens),
    cost: num(u.cost),
  };
  return usage.promptTokens !== undefined ||
    usage.completionTokens !== undefined ||
    usage.totalTokens !== undefined ||
    usage.cost !== undefined
    ? usage
    : undefined;
}

export async function generateChatCompletion(
  input: ChatInput,
  opts: ChatOptions
): Promise<ChatResult> {
  if (!opts.apiKey || opts.apiKey.trim().length === 0) {
    return fail("invalid_key");
  }
  if (!Array.isArray(input.messages) || input.messages.length === 0) {
    return fail("bad_request");
  }

  const doFetch = opts.fetchImpl ?? fetch;
  const primary = opts.model ?? DEFAULT_OPENROUTER_MODEL;
  const models = opts.fallbackModel ? [primary, opts.fallbackModel] : [primary];

  const body: Record<string, unknown> = {
    model: primary,
    models,
    messages: input.messages,
    // Ask OpenRouter to include USD cost in usage for later cost tracking.
    usage: { include: true },
  };
  if (input.maxTokens !== undefined) body.max_tokens = input.maxTokens;
  if (input.temperature !== undefined) body.temperature = input.temperature;

  let res: Response;
  try {
    res = await doFetch(OPENROUTER_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${opts.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    return fail(name === "TimeoutError" || name === "AbortError" ? "timeout" : "network_error");
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    // Unparseable body — classification depends on HTTP status.
    return fail(res.ok ? "invalid_response" : classifyStatus(res.status));
  }

  // OpenRouter can embed an error object even on non-2xx (and rarely on 200).
  const embedded = (json as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  if (embedded) {
    return fail(classifyErrorCode(embedded.code ?? res.status));
  }
  if (!res.ok) {
    return fail(classifyStatus(res.status));
  }

  const choice = (json as {
    choices?: { message?: { content?: unknown }; finish_reason?: unknown }[];
  } | null)?.choices?.[0];
  const content = choice?.message?.content;
  if (typeof content !== "string" || content.length === 0) {
    return fail("invalid_response");
  }

  const result: ChatOk = { ok: true, text: content };
  const usage = extractUsage(json);
  if (usage) result.usage = usage;
  const model = (json as { model?: unknown } | null)?.model;
  if (typeof model === "string") result.model = model;
  const fr = choice?.finish_reason;
  result.finishReason = typeof fr === "string" ? fr : null;
  return result;
}
