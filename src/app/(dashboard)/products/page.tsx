import type { Metadata } from "next";
import { Package } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";
import { getBusinessContext } from "@/lib/business/context";
import { createClient } from "@/lib/supabase/server";
import { ProductManager, type ProductRow } from "@/components/products/product-manager";

export const metadata: Metadata = { title: "Products" };

export default async function ProductsPage() {
  const { active } = await getBusinessContext();

  if (!active) {
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Products" description="Products and services your assistant can tell customers about." />
        <EmptyState icon={Package} title="No business" description="Create or select a business first." />
      </div>
    );
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("products")
    .select("id, name, description, price, currency, is_active")
    .eq("business_id", active.businessId)
    .order("is_active", { ascending: false })
    .order("name", { ascending: true })
    .limit(200);

  const canWrite = active.role === "owner" || active.role === "admin";

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Products"
        description="Your catalog. Owner/admin can manage."
      />
      <ProductManager products={(data ?? []) as ProductRow[]} canWrite={canWrite} />
    </div>
  );
}
