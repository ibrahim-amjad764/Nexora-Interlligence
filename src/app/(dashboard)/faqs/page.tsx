import type { Metadata } from "next";
import { CircleHelp } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";
import { getBusinessContext } from "@/lib/business/context";
import { createClient } from "@/lib/supabase/server";
import { FaqManager, type FaqRow } from "@/components/faqs/faq-manager";

export const metadata: Metadata = { title: "FAQs" };

export default async function FaqsPage() {
  const { active } = await getBusinessContext();

  if (!active) {
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="FAQs" description="Common questions your assistant can answer." />
        <EmptyState icon={CircleHelp} title="No business" description="Create or select a business first." />
      </div>
    );
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("business_faqs")
    .select("id, question, answer, sort_order, is_active")
    .eq("business_id", active.businessId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  const faqs = (data ?? []) as FaqRow[];
  const canWrite = active.role === "owner" || active.role === "admin";

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="FAQs"
        description="Questions and answers your WhatsApp assistant can use. Owner/admin can edit."
      />
      <FaqManager faqs={faqs} canWrite={canWrite} />
    </div>
  );
}
