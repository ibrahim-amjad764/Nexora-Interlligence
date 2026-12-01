import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * WhatsApp connection orchestration — the trusted server-side boundary.
 *
 * This module has NO runtime imports so it can be unit-tested in plain Node
 * with injected dependencies. The "use server" action in actions.ts supplies
 * the real Supabase admin client and the real Meta verifier.
 *
 * Order of operations (never reorder):
 *   1. userId present            (server-side claims — never form data)
 *   2. role owner/admin          (defense-in-depth; DB re-checks via
 *                                 business_role_for inside the RPC)
 *   3. Meta Graph API verification (fail => ZERO DB writes)
 *   4. service_role RPC create_whatsapp_connection (7-arg, Vault-atomic)
 */

export type ConnectInput = {
  wabaId: string;
  phoneNumberId: string;
  /** Optional user-submitted display number — IGNORED for storage; Meta's
   *  canonical display_phone_number is authoritative. */
  displayPhoneNumber?: string;
  accessToken: string;
  tokenExpiresAt?: string | null;
};

export type VerifyFn = (input: {
  wabaId: string;
  phoneNumberId: string;
  accessToken: string;
}) => Promise<
  | { ok: true; displayPhoneNumber: string; verifiedName?: string | null }
  | { ok: false; reason: string }
>;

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

export async function connectWhatsAppForBusiness(args: {
  /** Verified server-side user id (getClaims().sub). NULL => reject. */
  userId: string | null;
  /** Verified active business id (getBusinessContext — never form data). */
  businessId: string;
  /** Verified role of the user in that business. */
  role: string | null;
  input: ConnectInput;
  /** Service-role Supabase client (server-only). */
  admin: SupabaseClient;
  /** Injectable for tests; defaults to real Meta verifier in actions.ts. */
  verify?: VerifyFn;
}): Promise<ConnectResult> {
  const { userId, businessId, role, input, admin } = args;

  if (!userId) {
    return { ok: false, error: "You must be signed in." };
  }
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can manage WhatsApp connections." };
  }

  const verify = args.verify;
  if (!verify) {
    return { ok: false, error: "Verification is not configured." };
  }

  const result = await verify({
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

  const { data, error } = await admin.rpc("create_whatsapp_connection", {
    p_business_id: businessId,
    p_waba_id: input.wabaId,
    p_phone_number_id: input.phoneNumberId,
    p_display_phone_number: result.displayPhoneNumber, // Meta-canonical
    p_access_token: input.accessToken,                // verbatim, server-only
    p_created_by: userId,
    p_token_expires_at: input.tokenExpiresAt ?? null,
  });

  if (error) {
    return { ok: false, error: rpcErrorMessage(error) };
  }

  return { ok: true, connectionId: String(data) };
}
