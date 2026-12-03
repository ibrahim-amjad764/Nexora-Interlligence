import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logEvent } from "../log.ts";

/**
 * WhatsApp Cloud API webhook helpers.
 *
 * Security model:
 *  - GET verification compares hub.verify_token against META_WEBHOOK_VERIFY_TOKEN.
 *  - POST requires a valid X-Hub-Signature-256: HMAC-SHA256 of the RAW body
 *    keyed with META_APP_SECRET, compared in constant time. The JSON body is
 *    only parsed after the signature passes.
 *  - Tenant resolution happens exclusively inside ingest_whatsapp_message via
 *    the registered phone_number_id — payload business identifiers are never
 *    trusted (and the payload does not even contain one).
 */

// ---------------------------------------------------------------------------
// Payload schema (tolerant: Meta adds fields over time; we only require what
// we consume and let unknown keys pass through)
// ---------------------------------------------------------------------------

const waContactSchema = z.looseObject({
  wa_id: z.string().min(1),
  profile: z
    .looseObject({ name: z.string().optional() })
    .optional(),
});

const waMessageSchema = z.looseObject({
  from: z.string().min(1),
  id: z.string().min(1),
  timestamp: z.string().optional(),
  type: z.string().min(1),
  text: z.looseObject({ body: z.string() }).optional(),
});

// Meta attaches an errors[] array to failed statuses. Only the fields we
// surface are validated; anything else is ignored. A malformed errors field
// degrades to undefined rather than failing the whole payload.
const waStatusErrorSchema = z.looseObject({
  code: z.union([z.number(), z.string()]).optional(),
  title: z.string().optional(),
  message: z.string().optional(),
});

const waStatusSchema = z.looseObject({
  id: z.string().min(1),
  status: z.enum(["sent", "delivered", "read", "failed"]),
  timestamp: z.string().optional(),
  recipient_id: z.string().optional(),
  errors: z.array(waStatusErrorSchema).optional().catch(undefined),
});

const waChangeValueSchema = z.looseObject({
  messaging_product: z.string().optional(),
  // Optional: non-message fields (account_update, template updates, ...) carry
  // different value shapes. Changes without a phone_number_id are skipped
  // during processing rather than rejected — Meta sends many event types.
  metadata: z
    .looseObject({
      display_phone_number: z.string().optional(),
      phone_number_id: z.string().optional(),
    })
    .optional(),
  contacts: z.array(waContactSchema).optional(),
  messages: z.array(waMessageSchema).optional(),
  statuses: z.array(waStatusSchema).optional(),
});

const waEntrySchema = z.looseObject({
  id: z.string().optional(),
  changes: z.array(
    z.looseObject({
      field: z.string().optional(),
      value: waChangeValueSchema,
    })
  ),
});

export const whatsappWebhookSchema = z.looseObject({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(waEntrySchema),
});

export type WhatsAppWebhookPayload = z.infer<typeof whatsappWebhookSchema>;

const STATUS_ERROR_MAX = 500;

/**
 * Builds a concise, bounded failure detail from Meta's errors[] payload.
 * Uses only validated fields (code/title/message); never persists the raw
 * webhook payload. Returns null when there is nothing usable — a failed
 * status without errors is still processed safely.
 */
export function formatWhatsAppStatusError(
  errors: { code?: number | string; title?: string; message?: string }[] | undefined
): string | null {
  const first = errors?.[0];
  if (!first) return null;
  const detail = first.message ?? first.title ?? (first.code != null ? `error ${first.code}` : null);
  if (!detail) return null;
  const prefix = first.code != null ? `${first.code}: ` : "";
  return `${prefix}${detail}`.slice(0, STATUS_ERROR_MAX);
}

// ---------------------------------------------------------------------------
// Signature verification
// ---------------------------------------------------------------------------

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * Verifies X-Hub-Signature-256 against the raw request body.
 * Accepts the exact received bytes (Uint8Array) or a string (encoded utf8).
 * Returns false for missing/malformed headers — callers must reject before
 * parsing the payload.
 */
export function verifyWhatsAppSignature(
  rawBody: string | Uint8Array,
  header: string | null,
  appSecret: string
): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const hmac = createHmac("sha256", appSecret);
  if (typeof rawBody === "string") hmac.update(rawBody, "utf8");
  else hmac.update(rawBody);
  const expected = hmac.digest("hex");
  return safeEqualHex(header.slice("sha256=".length), expected);
}

/** Timing-safe comparison for the GET verification token. */
export function verifyWebhookToken(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  return safeEqualHex(provided, expected);
}

// ---------------------------------------------------------------------------
// Bounded body reader — 1 MiB cap enforced on BOTH the declared
// Content-Length and the actual streamed bytes (chunked / missing
// Content-Length safe). Bytes are counted, never characters; the body is
// never concatenated unbounded — chunks accumulate only up to the limit and
// the stream is cancelled the moment the limit is exceeded.
// ---------------------------------------------------------------------------

export const WEBHOOK_MAX_BODY_BYTES = 1_048_576; // 1 MiB

export type BoundedBodyResult =
  | { ok: true; body: Uint8Array }
  | { ok: false; reason: "too_large" | "read_error" };

export async function readBoundedWebhookBody(
  request: Request,
  maxBytes: number = WEBHOOK_MAX_BODY_BYTES
): Promise<BoundedBodyResult> {
  // Fast path: reject on declared length without touching the stream.
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const n = Number(declared);
    if (Number.isFinite(n) && n > maxBytes) {
      return { ok: false, reason: "too_large" };
    }
    // Malformed/negative Content-Length is NOT trusted — the stream check
    // below still enforces the real byte count.
  }

  const stream = request.body;
  if (!stream) {
    return { ok: true, body: new Uint8Array(0) };
  }

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, reason: "too_large" };
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return { ok: false, reason: "read_error" };
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, body };
}

// ---------------------------------------------------------------------------
// Payload processing
// ---------------------------------------------------------------------------

function epochToIso(epochSeconds: string | undefined): string | null {
  if (!epochSeconds || !/^\d+$/.test(epochSeconds)) return null;
  const ms = Number(epochSeconds) * 1000;
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

/**
 * Thrown when one or more SUPPORTED events fail to persist. The route maps
 * this to a non-2xx response so Meta retries the delivery. Retrying is safe:
 * ingestion is idempotent on wa_message_id and status updates are
 * last-write-wins, so already-processed events in a mixed batch simply
 * no-op on replay.
 *
 * Unsupported/ignored events (unknown fields, missing phone_number_id,
 * unknown phone numbers, duplicate wamids) never reach this path — they are
 * acknowledged with 200 by design.
 */
export class WebhookProcessingError extends Error {
  constructor(cause?: unknown) {
    super("One or more webhook events failed to process");
    this.name = "WebhookProcessingError";
    this.cause = cause;
  }
}

/**
 * Processes a validated webhook payload. Each message/status is ingested via
 * the service_role-only RPCs. ALL items are attempted even after a failure
 * (a later item may still succeed); if ANY supported event failed, a
 * WebhookProcessingError is thrown at the end so the whole delivery is
 * retried by Meta.
 *
 * Logs contain identifiers and error messages only — never access tokens,
 * signatures, or customer message content.
 */
export async function processWhatsAppWebhook(
  payload: WhatsAppWebhookPayload,
  admin: SupabaseClient
): Promise<void> {
  let failed = false;

  // ---------------------------------------------------------------------
  // Activation pass — runs BEFORE any message/status ingestion.
  //
  // Meta has no dedicated "subscription completed" webhook event: subscribing
  // an app to a WABA is the POST /{waba}/subscribed_apps API call. However,
  // Meta's documented delivery model only sends webhook events for WABAs the
  // app is subscribed to — so an HMAC-verified event carrying a
  // metadata.phone_number_id proves webhook delivery (i.e. subscription) is
  // live for that number. This is the only webhook-driven activation signal;
  // it is not an invented event.
  //
  // activate_whatsapp_connection is service_role-only, idempotent, row-locked,
  // and can never revive disconnected/error connections. A `false` return
  // (unknown PNID or non-activatable status) is a safe no-op. An RPC error is
  // a processing failure -> HTTP 500 -> Meta retries (safe: idempotent).
  // ---------------------------------------------------------------------
  const phoneNumberIds = new Set<string>();
  for (const entry of payload.entry) {
    for (const change of entry.changes) {
      const pnid = change.value.metadata?.phone_number_id;
      if (pnid) phoneNumberIds.add(pnid);
    }
  }

  for (const phoneNumberId of phoneNumberIds) {
    const { error: activationError } = await admin.rpc("activate_whatsapp_connection", {
      p_phone_number_id: phoneNumberId,
    });
    if (activationError) {
      failed = true;
      logEvent("webhook", "error", "connection_activation_failed", {
        code: activationError.code ?? null,
        message: activationError.message ?? null,
      });
    }
  }

  for (const entry of payload.entry) {
    for (const change of entry.changes) {
      const value = change.value;
      const phoneNumberId = value.metadata?.phone_number_id;

      // Changes without a routable phone number (non-message event types)
      // carry nothing we can act on — skip them safely.
      if (!phoneNumberId) continue;

      // Message status updates (delivered/read/failed for outbound messages)
      for (const status of value.statuses ?? []) {
        const { error } = await admin.rpc("update_whatsapp_message_status", {
          p_wa_message_id: status.id,
          p_status: status.status,
          p_status_error:
            status.status === "failed"
              ? formatWhatsAppStatusError(status.errors)
              : null,
        });
        if (error) {
          failed = true;
          logEvent("webhook", "error", "status_update_failed", {
            code: error.code ?? null,
            message: error.message ?? null,
          });
        }
      }

      // Inbound messages
      for (const message of value.messages ?? []) {
        const contact = value.contacts?.find((c) => c.wa_id === message.from);
        const { error } = await admin.rpc("ingest_whatsapp_message", {
          p_phone_number_id: phoneNumberId,
          p_wa_id: message.from,
          p_profile_name: contact?.profile?.name ?? null,
          p_wa_message_id: message.id,
          p_type: message.type,
          p_body: message.type === "text" ? (message.text?.body ?? null) : null,
          p_direction: "inbound",
          p_status: "received",
          p_meta_timestamp: epochToIso(message.timestamp),
        });

        // A null return means duplicate wamid or unknown phone number — both
        // are safe no-ops handled inside the RPC, not errors.
        if (error) {
          failed = true;
          logEvent("webhook", "error", "message_ingest_failed", {
            code: error.code ?? null,
            message: error.message ?? null,
          });
          continue;
        }

        // P4.2: enqueue an AI reply job keyed by wamid. enqueue_ai_job
        // resolves message+tenant from the stored row and is idempotent
        // (unique message_id); NULL = unknown/dup = safe no-op. An RPC error
        // fails the delivery so Meta retries — enqueue re-resolves on replay.
        const { error: enqueueError } = await admin.rpc("enqueue_ai_job", {
          p_wa_message_id: message.id,
        });
        if (enqueueError) {
          failed = true;
          logEvent("webhook", "error", "ai_job_enqueue_failed", {
            code: enqueueError.code ?? null,
            message: enqueueError.message ?? null,
          });
        }
      }
    }
  }

  if (failed) {
    throw new WebhookProcessingError();
  }
}
