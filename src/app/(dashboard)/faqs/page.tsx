import type { Metadata } from "next";
import { CircleHelp } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";

export const metadata: Metadata = { title: "FAQs" };

export default function FaqsPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="FAQs"
        description="Frequently asked questions your assistant can answer instantly."
      />
      <EmptyState
        icon={CircleHelp}
        title="No FAQs yet"
        description="Add common questions and answers so the assistant can resolve them without human help."
      />
    </div>
  );
}
