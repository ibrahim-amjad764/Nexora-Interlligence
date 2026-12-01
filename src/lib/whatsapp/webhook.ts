import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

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

const waStatusSchema = z.looseObject({
  id: z.string().min(1),
  status: z.enum(["sent", "delivered", "read", "failed"]),
  timestamp: z.string().optional(),
  recipient_id: z.string().optional(),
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
 * Returns false for missing/malformed headers — callers must reject before
 * parsing the payload.
 */
export function verifyWhatsAppSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  return safeEqualHex(header.slice("sha256=".length), expected);
}

/** Timing-safe comparison for the GET verification token. */
export function verifyWebhookToken(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  return safeEqualHex(provided, expected);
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
      console.error("[whatsapp webhook] connection activation failed", {
        code: activationError.code,
        message: activationError.message,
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
        });
        if (error) {
          failed = true;
          console.error("[whatsapp webhook] status update failed", {
            code: error.code,
            message: error.message,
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
          console.error("[whatsapp webhook] message ingest failed", {
            code: error.code,
            message: error.message,
          });
        }
      }
    }
  }

  if (failed) {
    throw new WebhookProcessingError();
  }
}
