"use client";

import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { BusinessSwitcher } from "@/components/dashboard/business-switcher";
import { UserProfileMenu } from "@/components/dashboard/user-menu";
import type { BusinessMembership } from "@/lib/business/context";

const PAGE_TITLES: [string, string][] = [
  ["/dashboard", "Overview"],
  ["/conversations", "Conversations"],
  ["/customers", "Customers"],
  ["/leads", "Leads"],
  ["/products", "Products"],
  ["/faqs", "FAQs"],
  ["/appointments", "Appointments"],
  ["/integrations", "Integrations"],
  ["/settings", "Settings"],
];

export function DashboardHeader({
  memberships,
  activeBusiness,
  userEmail,
  onMenuClick,
}: {
  memberships: BusinessMembership[];
  activeBusiness: BusinessMembership | null;
  userEmail: string;
  onMenuClick: () => void;
}) {
  const pathname = usePathname();
  const title =
    PAGE_TITLES.find(([href]) => pathname.startsWith(href))?.[1] ?? "Dashboard";

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:px-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onMenuClick}
          className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          aria-label="Open navigation"
        >
          <Menu className="size-5" />
        </button>
        <h1 className="text-base font-semibold">{title}</h1>
      </div>

      <div className="flex items-center gap-2">
        <BusinessSwitcher
          memberships={memberships}
          activeBusiness={activeBusiness}
        />
        <UserProfileMenu email={userEmail} />
      </div>
    </header>
  );
}
