import type { Metadata } from "next";
import { Settings } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Settings"
        description="Business preferences, team members and assistant configuration."
      />
      <EmptyState
        icon={Settings}
        title="Settings coming soon"
        description="Business settings such as timezone, team management and assistant behavior will be configurable here."
      />
    </div>
  );
}
