import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * WhatsApp connection orchestration — the trusted server-side boundary.
 *
 * This module has NO runtime imports so it can be unit-tested in plain Node
 * with injected dependencies. The "use server" action in actions.ts supplies
 * the real Supabase clients and the real Meta API functions.
 *
 * Order of operations (never reorder):
 *   1. userId present            (server-side claims — never form data)
 *   2. role owner/admin          (defense-in-depth; DB re-checks via
 *                                 business_role_for inside the RPC)
 *   3. debug_token: token valid + belongs to OUR app + has required scope
 *   4. Meta Graph API phone-number verification (fail => ZERO DB writes)
 *   5. service_role RPC create_whatsapp_connection (7-arg, Vault-atomic)
 *      — row MUST exist before subscribing so the first webhook can activate it
 *   6. subscribeWhatsAppWaba (POST subscribed_apps)
 *      — definitive rejection => pending-only rollback via
 *        delete_pending_whatsapp_connection (never removes active rows)
 *      — ambiguous outcome    => keep pending row; webhook may still activate
 *   7. connection activates on first HMAC-verified webhook event (Step 14)
 */

export type ConnectInput = {
  wabaId: string;
  phoneNumberId: string;
  /** Optional user-submitted display number — IGNORED for storage; Meta's
   *  canonical display_phone_number is authoritative. */
  displayPhoneNumber?: string;
  accessToken: string;
};

export type VerifyFn = (input: {
  wabaId: string;
  phoneNumberId: string;
  accessToken: string;
}) => Promise<
  | { ok: true; displayPhoneNumber: string; verifiedName?: string | null }
  | { ok: false; reason: string }
>;

export type DebugTokenFn = (input: {
  accessToken: string;
}) => Promise<
  | { ok: true; expiresAtIso: string | null }
  | { ok: false; reason: string }
>;

export type SubscribeFn = (input: {
  wabaId: string;
  accessToken: string;
  appId: string;
}) => Promise<
  | { ok: true }
  | { ok: false; reason: string; ambiguous: boolean }
>;

/** Pending-only cleanup for definitive subscribe failures on a connection
 *  created by THIS request. MUST run on the user-scoped client (the RPC
 *  requires auth.uid() and only deletes status='pending' rows atomically).
 *  Returns true when the row+secret were deleted, false when the row was not
 *  pending (e.g. raced to active) — callers must NOT fall back to unrestricted
 *  deletion in that case. */
export type DeletePendingConnectionFn = (connectionId: string) => Promise<boolean>;

/** Lookup used for the duplicate-PNID (23505) recovery path. */
export type FindConnectionFn = (
  phoneNumberId: string
) => Promise<{ id: string; business_id: string; status: string } | null>;

export type ConnectResult =
  | { ok: true; connectionId: string }
  | { ok: false; error: string };

const VERIFY_MESSAGES: Record<string, string> = {
  invalid_token: "The access token is invalid or expired. Generate a new token in the Meta App Dashboard.",
  no_access: "This token does not have access to the specified WhatsApp Business Account.",
  not_found: "The WhatsApp Business Account or phone number was not found for this token.",
  rate_limited: "Meta is rate limiting requests. Please try again in a moment.",
  not_in_waba: "This phone number does not belong to the specified WhatsApp Business Account.",
  missing_display_number: "Meta did not return a valid display phone number for this connection.",
  inconclusive: "Could not complete verification with Meta. Please try again.",
};

const DEBUG_MESSAGES: Record<string, string> = {
  invalid_token: "The access token is invalid or expired. Generate a new token in the Meta App Dashboard.",
  wrong_app: "This access token was not issued for the Nexora Meta app. Use a token generated through Nexora's WhatsApp connection flow.",
  missing_permission: "This token is missing the required WhatsApp Business management permission.",
  inconclusive: "Could not validate the access token with Meta. Please try again.",
};

const SUBSCRIBE_MESSAGES: Record<string, string> = {
  invalid_token: "The access token is invalid or expired. Generate a new token in the Meta App Dashboard.",
  no_access: "This token does not have permission to subscribe the WhatsApp Business Account to webhooks.",
  not_found: "The WhatsApp Business Account was not found for this token.",
  rate_limited: "Meta is rate limiting requests. Please try again in a moment.",
  inconclusive: "Could not confirm the WhatsApp subscription with Meta.",
};

const AMBIGUOUS_SUBSCRIBE_MESSAGE =
  "Meta did not confirm the WhatsApp subscription. The connection was saved and remains pending — it will activate automatically once Meta delivers its first webhook event, or you can try again.";

function rpcErrorMessage(error: { code?: string; message?: string }): string {
  const code = error.code ?? "";
  const msg = error.message ?? "";
  if (code === "23505" || msg.includes("duplicate key")) {
    return "This phone number is already connected to a business.";
  }
  if (code === "42501" || msg.includes("Only owners and admins")) {
    return "Only owners and admins can manage WhatsApp connections.";
  }
  if (code === "22023") {
    return "The submitted connection details are invalid.";
  }
  if (code === "28000") {
    return "Your session has expired. Please sign in again.";
  }
  return "Could not create the WhatsApp connection. Please try again.";
}

/** Default 23505-recovery lookup via the service-role client (RLS bypassed). */
async function defaultFindConnection(
  admin: SupabaseClient,
  phoneNumberId: string
): Promise<{ id: string; business_id: string; status: string } | null> {
  const { data } = await admin
    .from("whatsapp_connections")
    .select("id, business_id, status")
    .eq("phone_number_id", phoneNumberId)
    .maybeSingle();
  return (data as { id: string; business_id: string; status: string } | null) ?? null;
}

export async function connectWhatsAppForBusiness(args: {
  /** Verified server-side user id (getClaims().sub). NULL => reject. */
  userId: string | null;
  /** Verified active business id (getBusinessContext — never form data). */
  businessId: string;
  /** Verified role of the user in that business. */
  role: string | null;
  /** Our Meta app id — used for subscribed_apps reconciliation matching. */
  appId: string;
  input: ConnectInput;
  /** Service-role Supabase client (server-only). */
  admin: SupabaseClient;
  /** Meta Graph API phone-number verifier (Step 13). */
  verify: VerifyFn;
  /** Meta debug_token check — token must belong to OUR app. */
  debugToken: DebugTokenFn;
  /** Meta subscribed_apps call. */
  subscribe: SubscribeFn;
  /** Pending-only cleanup for definitive subscribe failures (user-scoped). */
  deletePendingConnection?: DeletePendingConnectionFn;
  /** 23505 recovery lookup; defaults to admin.from(). */
  findConnection?: FindConnectionFn;
}): Promise<ConnectResult> {
  const { userId, businessId, role, input, admin } = args;

  if (!userId) {
    return { ok: false, error: "You must be signed in." };
  }
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can manage WhatsApp connections." };
  }

  // 1. Token debug — MUST pass before any other Meta call or DB write.
  const debug = await args.debugToken({ accessToken: input.accessToken });
  if (!debug.ok) {
    return {
      ok: false,
      error: DEBUG_MESSAGES[debug.reason] ?? DEBUG_MESSAGES.inconclusive,
    };
  }

  // 2. WABA phone-number verification (exact PNID membership + canonical display).
  const result = await args.verify({
    wabaId: input.wabaId,
    phoneNumberId: input.phoneNumberId,
    accessToken: input.accessToken,
  });
  if (!result.ok) {
    return {
      ok: false,
      error: VERIFY_MESSAGES[result.reason] ?? VERIFY_MESSAGES.inconclusive,
    };
  }

  // 3. Create the pending connection — the row MUST exist before subscribing
  //    so the first webhook event can find it and activate it.
  const { data, error } = await admin.rpc("create_whatsapp_connection", {
    p_business_id: businessId,
    p_waba_id: input.wabaId,
    p_phone_number_id: input.phoneNumberId,
    p_display_phone_number: result.displayPhoneNumber, // Meta-canonical
    p_access_token: input.accessToken,                // verbatim, server-only
    p_created_by: userId,
    p_token_expires_at: debug.expiresAtIso,           // Meta-authoritative
  });

  if (error) {
    if (error.code !== "23505") {
      return { ok: false, error: rpcErrorMessage(error) };
    }
    // Duplicate global PNID — recovery path: only a PENDING row owned by THIS
    // business gets a safe retry hint. We NEVER delete/recreate it here: the
    // stored Vault token may differ from the submitted one, and a concurrent
    // webhook may have just activated it. active/disconnected/error and
    // cross-tenant rows are never touched.
    const find =
      args.findConnection ??
      ((pnid: string) => defaultFindConnection(admin, pnid));
    const existing = await find(input.phoneNumberId);

    if (!existing) {
      return { ok: false, error: "This phone number is already connected to a business." };
    }
    if (existing.business_id !== businessId) {
      return { ok: false, error: "This phone number is already connected to another business." };
    }
    if (existing.status === "pending") {
      return {
        ok: false,
        error: "This phone number already has a pending WhatsApp connection. Wait for it to activate, or remove it before reconnecting.",
      };
    }
    return {
      ok: false,
      error: "This phone number is already registered. Remove the existing connection before reconnecting.",
    };
  }
  const connectionId = String(data);

  // 4. Subscribe OUR app to the WABA's webhooks.
  const sub = await args.subscribe({
    wabaId: input.wabaId,
    accessToken: input.accessToken,
    appId: args.appId,
  });

  if (!sub.ok) {
    if (sub.ambiguous) {
      // Meta may have applied the subscription — NEVER delete the row.
      return { ok: false, error: AMBIGUOUS_SUBSCRIBE_MESSAGE };
    }
    // Definitive rejection — subscription provably did not happen. Remove ONLY
    // the pending row+secret created by THIS request via the atomic
    // pending-only RPC (safe against activation races). A `false` return means
    // the row changed state concurrently — do NOT fall back to unrestricted
    // deletion.
    if (args.deletePendingConnection) {
      let deleted: boolean;
      try {
        deleted = await args.deletePendingConnection(connectionId);
      } catch {
        return {
          ok: false,
          error: `${SUBSCRIBE_MESSAGES[sub.reason] ?? SUBSCRIBE_MESSAGES.inconclusive} Automatic cleanup failed; please remove the pending connection manually.`,
        };
      }
      if (!deleted) {
        return {
          ok: false,
          error: `${SUBSCRIBE_MESSAGES[sub.reason] ?? SUBSCRIBE_MESSAGES.inconclusive} The connection state changed concurrently; refresh and try again.`,
        };
      }
    }
    return {
      ok: false,
      error: SUBSCRIBE_MESSAGES[sub.reason] ?? SUBSCRIBE_MESSAGES.inconclusive,
    };
  }

  return { ok: true, connectionId };
}
