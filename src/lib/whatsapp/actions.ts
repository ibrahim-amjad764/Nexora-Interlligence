"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getServerEnv } from "@/lib/env.server";
import { getBusinessContext } from "@/lib/business/context";
import {
  debugWhatsAppToken,
  subscribeWhatsAppWaba,
  verifyWhatsAppCredentials,
} from "@/lib/whatsapp/meta";
import { z } from "zod";
import { connectWhatsAppForBusiness } from "@/lib/whatsapp/connect";
import {
  disconnectWhatsAppConnection,
  removeWhatsAppConnection,
} from "@/lib/whatsapp/lifecycle";
import { connectWhatsAppSchema } from "@/lib/whatsapp/schemas";

/**
 * Connect a WhatsApp Business phone number to the active business.
 *
 * Flow: server-side claims -> active business + role -> zod validation ->
 * debug_token (our app + required scope) -> Meta phone-number verification ->
 * pending connection RPC (Vault-atomic) -> subscribed_apps -> first signed
 * webhook activates the connection (Step 14).
 */
export async function connectWhatsApp(
  formData: FormData
): Promise<{ ok?: true; connectionId?: string; error?: string }> {
  const supabase = await createClient();
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  if (claimsError || !claimsData?.claims?.sub) {
    return { error: "You must be signed in." };
  }
  const userId = claimsData.claims.sub as string;

  const { active } = await getBusinessContext();
  if (!active) {
    return { error: "No business selected. Please create or select a business first." };
  }

  const parsed = connectWhatsAppSchema.safeParse({
    wabaId: formData.get("wabaId"),
    phoneNumberId: formData.get("phoneNumberId"),
    displayPhoneNumber: formData.get("displayPhoneNumber") ?? undefined,
    accessToken: formData.get("accessToken"),
    tokenExpiresAt: formData.get("tokenExpiresAt") ?? undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const env = getServerEnv();
  const metaAppId = env.META_APP_ID;
  if (!metaAppId) {
    return { error: "Meta app is not configured on the server." };
  }

  const admin = createAdminClient();
  const result = await connectWhatsAppForBusiness({
    userId,
    businessId: active.businessId,
    role: active.role,
    appId: metaAppId,
    input: {
      wabaId: parsed.data.wabaId,
      phoneNumberId: parsed.data.phoneNumberId,
      displayPhoneNumber: parsed.data.displayPhoneNumber,
      accessToken: parsed.data.accessToken, // verbatim — never trimmed
    },
    admin,
    verify: (input) => verifyWhatsAppCredentials(input),
    debugToken: ({ accessToken }) =>
      debugWhatsAppToken({
        accessToken,
        appId: metaAppId,
        appSecret: env.META_APP_SECRET,
      }),
    subscribe: ({ wabaId, accessToken, appId }) =>
      subscribeWhatsAppWaba({ wabaId, accessToken, appId }),
    // delete_pending_whatsapp_connection requires auth.uid() and only removes
    // status='pending' rows — must use the user-scoped client, NOT admin.
    deletePendingConnection: async (connectionId) => {
      const { data, error } = await supabase.rpc(
        "delete_pending_whatsapp_connection",
        { p_connection_id: connectionId }
      );
      if (error) throw error;
      return data === true;
    },
  });

  if (!result.ok) return { error: result.error };
  return { ok: true, connectionId: result.connectionId };
}

// ---------------------------------------------------------------------------
// Lifecycle actions — disconnect / remove. Both run on the USER-SCOPED client
// only: the RPCs require auth.uid() and enforce owner/admin authorization
// themselves. Service-role is never used. Neither calls Meta APIs; removing a
// local connection does NOT unsubscribe the Meta app from the WABA (deferred).
// ---------------------------------------------------------------------------

const connectionIdSchema = z.string().uuid("Invalid connection ID.");

async function lifecycleUserId(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<string | null> {
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  if (claimsError || !claimsData?.claims?.sub) return null;
  return claimsData.claims.sub as string;
}

export async function disconnectWhatsApp(
  connectionId: string
): Promise<{ ok?: true; error?: string }> {
  const parsed = connectionIdSchema.safeParse(connectionId);
  if (!parsed.success) return { error: "Invalid connection ID." };

  const supabase = await createClient();
  const userId = await lifecycleUserId(supabase);
  const result = await disconnectWhatsAppConnection({
    userId,
    connectionId: parsed.data,
    rpc: async (fn, args) => {
      const { error } = await supabase.rpc(fn, args);
      return { error };
    },
  });
  if (!result.ok) return { error: result.error };
  return { ok: true };
}

export async function removeWhatsAppConnectionAction(
  connectionId: string
): Promise<{ ok?: true; error?: string }> {
  const parsed = connectionIdSchema.safeParse(connectionId);
  if (!parsed.success) return { error: "Invalid connection ID." };

  const supabase = await createClient();
  const userId = await lifecycleUserId(supabase);
  const result = await removeWhatsAppConnection({
    userId,
    connectionId: parsed.data,
    rpc: async (fn, args) => {
      const { error } = await supabase.rpc(fn, args);
      return { error };
    },
  });
  if (!result.ok) return { error: result.error };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// P5.1: conversation handoff — owner/admin hand a thread to a human agent
// ('human') or return it to the AI ('ai'). The RPC enforces auth.uid() +
// owner/admin role itself; user-scoped client only, never service-role.
// ---------------------------------------------------------------------------

const conversationIdSchema = z.string().uuid("Invalid conversation ID.");
const handoffStatusSchema = z.enum(["ai", "human"]);

async function setHandoff(
  conversationId: string,
  status: "ai" | "human"
): Promise<{ ok?: true; error?: string }> {
  const parsedId = conversationIdSchema.safeParse(conversationId);
  const parsedStatus = handoffStatusSchema.safeParse(status);
  if (!parsedId.success || !parsedStatus.success) {
    return { error: "Invalid request." };
  }

  const supabase = await createClient();
  const userId = await lifecycleUserId(supabase);
  if (!userId) return { error: "Not authenticated." };

  const { error } = await supabase.rpc("set_conversation_handoff", {
    p_conversation_id: parsedId.data,
    p_status: parsedStatus.data,
  });
  if (error) return { error: "Unable to update handoff state." };
  return { ok: true };
}

export async function handoffConversation(
  conversationId: string
): Promise<{ ok?: true; error?: string }> {
  return setHandoff(conversationId, "human");
}

export async function resumeAiConversation(
  conversationId: string
): Promise<{ ok?: true; error?: string }> {
  return setHandoff(conversationId, "ai");
}
