import { NextRequest, NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env.server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  WebhookProcessingError,
  processWhatsAppWebhook,
  verifyWebhookToken,
  verifyWhatsAppSignature,
  whatsappWebhookSchema,
} from "@/lib/whatsapp/webhook";

/**
 * GET /api/webhooks/whatsapp — Meta webhook verification handshake.
 * Meta sends hub.mode=subscribe, hub.challenge, hub.verify_token. We echo the
 * challenge only when the verify token matches (timing-safe).
 */
export async function GET(request: NextRequest) {
  const { META_WEBHOOK_VERIFY_TOKEN } = getServerEnv();

  const params = request.nextUrl.searchParams;
  const mode = params.get("hub.mode");
  const challenge = params.get("hub.challenge");
  const token = params.get("hub.verify_token");

  if (mode !== "subscribe" || !challenge || !verifyWebhookToken(token, META_WEBHOOK_VERIFY_TOKEN)) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  return new NextResponse(challenge, { status: 200, headers: { "content-type": "text/plain" } });
}

/**
 * POST /api/webhooks/whatsapp — inbound WhatsApp events.
 *
 * Order of operations is deliberate:
 *  1. Read the RAW body (signature is computed over exact bytes).
 *  2. Verify X-Hub-Signature-256 — reject 401 before any parsing.
 *  3. Parse JSON + Zod-validate — malformed payloads get 400.
 *  4. Process via service_role-only RPCs (tenant resolved by phone_number_id).
 *  5. Return 200 only when every supported event persisted. If any RPC fails
 *     (transient DB/network error), return 500 so Meta retries the delivery —
 *     already-stored events are safe because ingestion is idempotent.
 */
export async function POST(request: NextRequest) {
  const { META_APP_SECRET } = getServerEnv();

  const rawBody = await request.text();

  const signature = request.headers.get("x-hub-signature-256");
  if (!verifyWhatsAppSignature(rawBody, signature, META_APP_SECRET)) {
    return new NextResponse("Invalid signature", { status: 401 });
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return new NextResponse("Invalid JSON", { status: 400 });
  }

  const parsed = whatsappWebhookSchema.safeParse(json);
  if (!parsed.success) {
    return new NextResponse("Invalid payload", { status: 400 });
  }

  const admin = createAdminClient();
  try {
    await processWhatsAppWebhook(parsed.data, admin);
  } catch (error) {
    if (error instanceof WebhookProcessingError) {
      return NextResponse.json({ error: "processing_failed" }, { status: 500 });
    }
    throw error;
  }

  return NextResponse.json({ ok: true });
}
