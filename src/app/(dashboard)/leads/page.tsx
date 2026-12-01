import type { Metadata } from "next";
import { Target } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";

export const metadata: Metadata = { title: "Leads" };

export default function LeadsPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Leads"
        description="Potential customers identified by your assistant will be listed here."
      />
      <EmptyState
        icon={Target}
        title="No leads yet"
        description="When the assistant detects buying intent in conversations, leads will be captured automatically."
      />
    </div>
  );
}
