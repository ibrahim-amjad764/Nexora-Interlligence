import { cache } from "react";
import { cookies } from "next/headers";
import { requireAuth } from "@/lib/auth/guards";

export const ACTIVE_BUSINESS_COOKIE = "nexora_active_business";

export type BusinessMembership = {
  businessId: string;
  name: string;
  role: string;
  timezone: string;
};

export type BusinessContext = {
  memberships: BusinessMembership[];
  /** The verified active business, or null when the user has none. */
  active: BusinessMembership | null;
};

/**
 * Resolves the current user's business context for this request.
 *
 * Security model:
 * - Memberships come from RLS-scoped queries as the authenticated user —
 *   the browser can never see or forge another tenant's rows.
 * - The `nexora_active_business` cookie is a *preference only*. Its value is
 *   accepted solely when it matches a live membership returned by RLS; a
 *   forged or revoked ID simply falls back to the first membership.
 * - Deduped per request via React `cache()` so layouts and pages share one
 *   resolution.
 */
export const getBusinessContext = cache(
  async (): Promise<BusinessContext> => {
    const supabase = await requireAuth();

    const { data: members } = await supabase
      .from("business_members")
      .select("business_id, role");

    if (!members || members.length === 0) {
      return { memberships: [], active: null };
    }

    const businessIds = members.map((m) => m.business_id);

    const [{ data: businesses }, { data: settings }] = await Promise.all([
      supabase.from("businesses").select("id, name").in("id", businessIds),
      supabase
        .from("business_settings")
        .select("business_id, timezone")
        .in("business_id", businessIds),
    ]);

    const nameById = new Map((businesses ?? []).map((b) => [b.id, b.name]));
    const tzById = new Map(
      (settings ?? []).map((s) => [s.business_id, s.timezone])
    );
    const roleById = new Map(members.map((m) => [m.business_id, m.role]));

    const memberships: BusinessMembership[] = businessIds
      .map((id) => ({
        businessId: id,
        name: nameById.get(id) ?? "Unnamed business",
        role: roleById.get(id) ?? "member",
        timezone: tzById.get(id) ?? "UTC",
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const cookieStore = await cookies();
    const preferred = cookieStore.get(ACTIVE_BUSINESS_COOKIE)?.value;
    const active =
      memberships.find((m) => m.businessId === preferred) ?? memberships[0];

    return { memberships, active };
  }
);
