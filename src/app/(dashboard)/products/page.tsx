import type { Metadata } from "next";
import { Package } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";

export const metadata: Metadata = { title: "Products" };

export default function ProductsPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Products"
        description="Your product catalog that the assistant can recommend in chats."
      />
      <EmptyState
        icon={Package}
        title="No products yet"
        description="Add your products and services so the assistant can answer questions and make recommendations."
      />
    </div>
  );
}
