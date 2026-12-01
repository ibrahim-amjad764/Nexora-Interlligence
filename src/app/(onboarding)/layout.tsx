import { requireAuth } from "@/lib/auth/guards";

/**
 * Guard for the onboarding flow. Onboarding lives outside the dashboard
 * shell so the business-creation experience stays clean — no sidebar or
 * module navigation — while still requiring an authenticated session.
 */
export default async function OnboardingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireAuth();
  return <>{children}</>;
}
