import type { Metadata } from "next";
import { MessageSquare } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";

export const metadata: Metadata = { title: "Conversations" };

export default function ConversationsPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Conversations"
        description="WhatsApp conversations handled by your AI assistant will appear here."
      />
      <EmptyState
        icon={MessageSquare}
        title="No conversations yet"
        description="Once your WhatsApp number is connected, incoming and outgoing conversations will show up in this inbox."
      />
    </div>
  );
}
