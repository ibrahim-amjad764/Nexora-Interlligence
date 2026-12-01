import type { Metadata } from "next";
import { Plug } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";

export const metadata: Metadata = { title: "Integrations" };

export default function IntegrationsPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Integrations"
        description="Connect WhatsApp, calendars and other services to your assistant."
      />
      <EmptyState
        icon={Plug}
        title="No integrations yet"
        description="WhatsApp Business connection and calendar integrations will be configurable here."
      />
    </div>
  );
}
