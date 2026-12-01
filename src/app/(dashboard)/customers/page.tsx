import type { Metadata } from "next";
import { Users } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";

export const metadata: Metadata = { title: "Customers" };

export default function CustomersPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Customers"
        description="Customer profiles built from WhatsApp conversations will appear here."
      />
      <EmptyState
        icon={Users}
        title="No customers yet"
        description="As your assistant chats with customers, their profiles and history will be collected here."
      />
    </div>
  );
}
