import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth/guards";
import { getBusinessContext } from "@/lib/business/context";
import { DashboardShell } from "@/components/dashboard/shell";

/**
 * Application shell for every (dashboard) route.
 *
 * - `requireAuth()` verifies the session server-side via `getClaims()`.
 * - `getBusinessContext()` resolves memberships through RLS and the
 *   verified active-business preference. Users with no business are sent to
 *   onboarding — every dashboard page requires tenant context.
 */
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await requireAuth();
  const context = await getBusinessContext();

  if (!context.active) {
    redirect("/onboarding");
  }

  const { data: userData } = await supabase.auth.getUser();

  return (
    <DashboardShell
      memberships={context.memberships}
      activeBusiness={context.active}
      userEmail={userData.user?.email ?? ""}
    >
      {children}
    </DashboardShell>
  );
}
