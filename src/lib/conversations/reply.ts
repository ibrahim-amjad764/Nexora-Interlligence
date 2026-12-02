/**
 * Manual agent reply orchestration (P6.1) — DI-testable core.
 * send -> record; safe error mapping; no token/PII leakage.
 */

import type { SendTextResult } from "../whatsapp/send.ts";

export type SendContext = {
  business_id: string;
  wa_id: string;
  phone_number_id: string;
  access_token: string | null;
  handoff_status: string | null;
};

export type ReplyRpc = (
  fn: string,
  args: Record<string, unknown>
) => Promise<{ data?: unknown; error?: { message?: string } | null }>;

export type ReplyDeps = {
  rpc: ReplyRpc;
  sendText: (input: {
    phoneNumberId: string;
    token: string;
    to: string;
    body: string;
  }) => Promise<SendTextResult>;
};

export type ReplyResult =
  | { ok: true }
  | { ok: false; error: string };

const SAFE_SEND_ERRORS: Record<string, string> = {
  invalid_token: "WhatsApp rejected the access token — reconnect the number.",
  undeliverable: "Message could not be delivered — the customer has not messaged in over 24 hours, or the number is invalid.",
  bad_request: "WhatsApp rejected the message.",
  rate_limited: "WhatsApp is rate limiting — try again shortly.",
  provider_error: "WhatsApp returned a server error — try again.",
  timeout: "WhatsApp did not respond in time — try again.",
  network_error: "Could not reach WhatsApp — try again.",
  invalid_response: "WhatsApp returned an unexpected response.",
};

export async function sendManualReplyCore(
  deps: ReplyDeps,
  conversationId: string,
  body: string
): Promise<ReplyResult> {
  const text = body.trim();
  if (!text) return { ok: false, error: "Message cannot be empty." };
  if (text.length > 4096) return { ok: false, error: "Message too long (max 4096 characters)." };

  // 1. Resolve send context via RPC (role + tenant verified inside).
  const ctxRes = await deps.rpc("conversation_send_context", {
    p_conversation_id: conversationId,
  });
  if (ctxRes.error) {
    return { ok: false, error: "Unable to load conversation." };
  }
  const rows = Array.isArray(ctxRes.data) ? ctxRes.data : [];
  const ctx = rows[0] as SendContext | undefined;
  if (!ctx) return { ok: false, error: "Conversation not found or not connected." };
  if (!ctx.phone_number_id || !ctx.access_token || !ctx.wa_id) {
    return { ok: false, error: "No active WhatsApp connection for this business." };
  }

  // 2. Send via WhatsApp Cloud API.
  const sent = await deps.sendText({
    phoneNumberId: ctx.phone_number_id,
    token: ctx.access_token,
    to: ctx.wa_id,
    body: text,
  });
  if (!sent.ok) {
    return { ok: false, error: SAFE_SEND_ERRORS[sent.reason] ?? "Failed to send message." };
  }

  // 3. Persist outbound row + auto-handoff atomically.
  const rec = await deps.rpc("record_manual_reply", {
    p_conversation_id: conversationId,
    p_wamid: sent.waMessageId,
    p_body: text,
  });
  if (rec.error) {
    // Message WAS sent to WhatsApp but local persistence failed — surface
    // honestly; a retry would resend (at-least-once), so warn accordingly.
    return {
      ok: false,
      error: "Message sent but failed to save locally — refresh before retrying to avoid duplicates.",
    };
  }
  return { ok: true };
}
