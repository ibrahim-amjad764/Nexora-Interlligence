import type { Metadata } from "next";
import Link from "next/link";
import {
  CalendarDays,
  CircleHelp,
  LayoutDashboard,
  MessageSquare,
  Package,
  Plug,
  Target,
  Users,
} from "lucide-react";
import { getBusinessContext } from "@/lib/business/context";
import { PageHeader } from "@/components/dashboard/page-header";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const metadata: Metadata = { title: "Overview" };

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
};

const MODULES = [
  { href: "/conversations", label: "Conversations", icon: MessageSquare },
  { href: "/customers", label: "Customers", icon: Users },
  { href: "/leads", label: "Leads", icon: Target },
  { href: "/products", label: "Products", icon: Package },
  { href: "/faqs", label: "FAQs", icon: CircleHelp },
  { href: "/appointments", label: "Appointments", icon: CalendarDays },
  { href: "/integrations", label: "Integrations", icon: Plug },
];

export default async function DashboardPage() {
  const { active } = await getBusinessContext();

  // Layout guarantees an active business; this is a defensive fallback.
  if (!active) return null;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={`Welcome to ${active.name}`}
        description="Your business dashboard is ready. Modules are being built — here's what's coming."
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader>
            <CardDescription>Your role</CardDescription>
            <CardTitle className="text-lg">
              {ROLE_LABELS[active.role] ?? active.role}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Timezone</CardDescription>
            <CardTitle className="text-lg">{active.timezone}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Businesses</CardDescription>
            <CardTitle className="text-lg">
              <Link href="/onboarding" className="hover:underline">
                Manage
              </Link>
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <h2 className="mb-3 mt-8 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
        <LayoutDashboard className="size-4" />
        Modules
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {MODULES.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href}>
            <Card className="h-full transition-colors hover:bg-muted/50">
              <CardHeader>
                <div className="mb-1 flex size-9 items-center justify-center rounded-lg bg-muted">
                  <Icon className="size-4 text-muted-foreground" />
                </div>
                <CardTitle className="text-base">{label}</CardTitle>
                <CardDescription>Coming soon</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
