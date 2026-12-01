"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBusinessContext } from "@/lib/business/context";
import { verifyWhatsAppCredentials } from "@/lib/whatsapp/meta";
import { connectWhatsAppForBusiness } from "@/lib/whatsapp/connect";
import { connectWhatsAppSchema } from "@/lib/whatsapp/schemas";

/**
 * Connect a WhatsApp Business phone number to the active business.
 *
 * Flow: server-side claims -> active business + role -> zod validation ->
 * Meta Graph API verification -> service-role 7-arg RPC (Vault-atomic).
 * No DB write of any kind happens before Meta verification succeeds.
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

  const admin = createAdminClient();
  const result = await connectWhatsAppForBusiness({
    userId,
    businessId: active.businessId,
    role: active.role,
    input: {
      wabaId: parsed.data.wabaId,
      phoneNumberId: parsed.data.phoneNumberId,
      displayPhoneNumber: parsed.data.displayPhoneNumber,
      accessToken: parsed.data.accessToken, // verbatim — never trimmed
      tokenExpiresAt: parsed.data.tokenExpiresAt || null,
    },
    admin,
    verify: (input) => verifyWhatsAppCredentials(input),
  });

  if (!result.ok) return { error: result.error };
  return { ok: true, connectionId: result.connectionId };
}
