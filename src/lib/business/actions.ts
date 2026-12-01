"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireAuth } from "@/lib/auth/guards";
import { businessSchema } from "@/lib/business/schemas";
import { ACTIVE_BUSINESS_COOKIE } from "@/lib/business/context";

export type CreateBusinessResult = {
  error?: string;
};

/**
 * Creates a business for the currently authenticated user.
 *
 * Security notes:
 * - Identity is verified server-side with `getClaims()` — the browser never
 *   supplies a user id, owner id or role.
 * - The name is re-validated with Zod before hitting the database.
 * - All writes go through `public.create_business()`, which atomically
 *   creates the business, the owner's `business_members` row (role 'owner',
 *   derived from `auth.uid()`) and the `business_settings` row. No direct
 *   table inserts happen here.
 */
export async function createBusiness(
  formData: FormData
): Promise<CreateBusinessResult> {
  const supabase = await createClient();

  const { data: claimsData } = await supabase.auth.getClaims();
  if (!claimsData?.claims) {
    return { error: "You must be signed in to create a business." };
  }

  const parsed = businessSchema.safeParse({
    name: formData.get("name"),
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid business name.",
    };
  }

  const { error } = await supabase.rpc("create_business", {
    p_name: parsed.data.name,
  });

  if (error) {
    // DB-side validation (22023) and auth (28000) messages are safe to show;
    // anything unexpected gets a generic message.
    const message = error.message ?? "";
    if (message.includes("Business name")) {
      return {
        error: "Business name must be between 1 and 120 characters.",
      };
    }
    if (message.includes("Authentication required")) {
      return { error: "Your session has expired. Please sign in again." };
    }
    return { error: "Could not create the business. Please try again." };
  }

  redirect("/dashboard");
}

/**
 * Stores the user's preferred active business in an HttpOnly cookie.
 *
 * The cookie is a *preference*, never proof of access: the supplied ID is
 * verified against live RLS-scoped memberships before being stored, and
 * `getBusinessContext()` re-validates it against fresh memberships on every
 * request. A forged or revoked ID is rejected here and ignored there.
 */
export async function setActiveBusiness(
  businessId: string
): Promise<{ error?: string }> {
  if (typeof businessId !== "string" || businessId.length === 0) {
    return { error: "Invalid business selection." };
  }

  const supabase = await requireAuth();

  // RLS guarantees this only returns a row when the caller is a member.
  const { data: membership } = await supabase
    .from("business_members")
    .select("business_id")
    .eq("business_id", businessId)
    .maybeSingle();

  if (!membership) {
    return { error: "You are not a member of that business." };
  }

  const cookieStore = await cookies();
  cookieStore.set(ACTIVE_BUSINESS_COOKIE, businessId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });

  return {};
}
