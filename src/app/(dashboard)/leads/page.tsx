import type { Metadata } from "next";
import { UserPlus } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";
import { getBusinessContext } from "@/lib/business/context";
import { createClient } from "@/lib/supabase/server";
import { LeadManager, type LeadRow } from "@/components/leads/lead-manager";

export const metadata: Metadata = { title: "Leads" };

const STATUS_RANK: Record<string, number> = { new: 0, contacted: 1, qualified: 2, converted: 3, lost: 4 };

export default async function LeadsPage() {
  const { active } = await getBusinessContext();

  if (!active) {
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Leads" description="Track potential customers through your pipeline." />
        <EmptyState icon={UserPlus} title="No business" description="Create or select a business first." />
      </div>
    );
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("leads")
    .select("id, name, phone, email, notes, status, contact_id")
    .eq("business_id", active.businessId)
    .order("created_at", { ascending: false })
    .limit(200);

  const leads = ((data ?? []) as LeadRow[]).sort(
    (a, b) => (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9)
  );

  const canWrite = active.role === "owner" || active.role === "admin";

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title="Leads" description="Your sales pipeline. Owner/admin can manage." />
      <LeadManager leads={leads} canWrite={canWrite} />
    </div>
  );
}
