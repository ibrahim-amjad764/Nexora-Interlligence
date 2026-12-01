"use client";

import { useState } from "react";
import { DashboardSidebar } from "@/components/dashboard/sidebar";
import { DashboardHeader } from "@/components/dashboard/header";
import type { BusinessMembership } from "@/lib/business/context";

export function DashboardShell({
  memberships,
  activeBusiness,
  userEmail,
  children,
}: {
  memberships: BusinessMembership[];
  activeBusiness: BusinessMembership | null;
  userEmail: string;
  children: React.ReactNode;
}) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  return (
    <div className="min-h-svh bg-muted/30">
      <DashboardSidebar
        mobileOpen={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
      />

      <div className="flex min-h-svh flex-col lg:pl-64">
        <DashboardHeader
          memberships={memberships}
          activeBusiness={activeBusiness}
          userEmail={userEmail}
          onMenuClick={() => setMobileNavOpen(true)}
        />
        <main className="flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
