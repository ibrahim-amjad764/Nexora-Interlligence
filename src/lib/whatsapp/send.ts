/**
 * WhatsApp outbound text sender (P4.4). meta.ts conventions: native fetch,
 * fetchImpl DI, fixed Graph host, Bearer token only, no retries, safe errors.
 */

const GRAPH_HOST = "https://graph.facebook.com";
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_API_VERSION = "v26.0";

export type SendTextOk = { ok: true; waMessageId: string };
export type SendTextFailReason =
  | "invalid_token"      // 190 / OAuth — credential dead, non-retryable
  | "undeliverable"      // 131047 24h window / invalid recipient — terminal
  | "bad_request"        // 4xx other
  | "rate_limited"       // 429
  | "provider_error"     // 5xx
  | "timeout"
  | "network_error"
  | "invalid_response";
export type SendTextFail = {
  ok: false;
  reason: SendTextFailReason;
  retryable: boolean;
  message: string;
};
export type SendTextResult = SendTextOk | SendTextFail;

export const SEND_FAILURE_MESSAGES: Record<SendTextFailReason, string> = {
  invalid_token: "WhatsApp rejected the access token.",
  undeliverable: "The message could not be delivered to this recipient.",
  bad_request: "WhatsApp rejected the send request.",
  rate_limited: "WhatsApp is rate limiting sends.",
  provider_error: "WhatsApp returned a server error.",
  timeout: "WhatsApp did not respond in time.",
  network_error: "Could not reach WhatsApp.",
  invalid_response: "WhatsApp returned an unexpected response.",
};

const RETRYABLE: ReadonlySet<SendTextFailReason> = new Set([
  "rate_limited",
  "provider_error",
  "timeout",
  "network_error",
  "invalid_response",
]);

function fail(reason: SendTextFailReason): SendTextFail {
  return { ok: false, reason, retryable: RETRYABLE.has(reason), message: SEND_FAILURE_MESSAGES[reason] };
}

type GraphError = { error?: { code?: number; message?: string } };

function classify(status: number, code: unknown): SendTextFailReason {
  if (code === 190 || status === 401) return "invalid_token";
  // 131047 = 24h customer-service window; 131026 = undeliverable recipient.
  if (code === 131047 || code === 131026) return "undeliverable";
  if (status === 400) return "bad_request";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "provider_error";
  return "invalid_response";
}

export type SendTextInput = {
  phoneNumberId: string;
  token: string;
  to: string; // wa_id
  body: string;
};

export type SendTextOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  apiVersion?: string;
};

export async function sendWhatsAppText(
  input: SendTextInput,
  opts: SendTextOptions = {}
): Promise<SendTextResult> {
  if (!input.token || input.token.trim().length === 0) return fail("invalid_token");
  if (!input.phoneNumberId || !input.to || !input.body?.trim()) return fail("bad_request");

  const doFetch = opts.fetchImpl ?? fetch;
  const version = opts.apiVersion ?? process.env.META_GRAPH_API_VERSION ?? DEFAULT_API_VERSION;
  const url = `${GRAPH_HOST}/${version}/${encodeURIComponent(input.phoneNumberId)}/messages`;

  let res: Response;
  try {
    res = await doFetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${input.token}`,
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: input.to,
        type: "text",
        text: { body: input.body },
      }),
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
    return fail(res.ok ? "invalid_response" : classify(res.status, undefined));
  }

  const gerr = (json as GraphError | null)?.error;
  if (gerr) {
    return fail(classify(res.status, gerr.code));
  }
  if (!res.ok) {
    return fail(classify(res.status, undefined));
  }

  const wamid = (json as { messages?: { id?: unknown }[] } | null)?.messages?.[0]?.id;
  if (typeof wamid !== "string" || wamid.length === 0) {
    return fail("invalid_response");
  }
  return { ok: true, waMessageId: wamid };
}
