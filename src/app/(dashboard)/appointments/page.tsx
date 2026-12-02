import type { Metadata } from "next";
import { CalendarDays } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";
import { getBusinessContext } from "@/lib/business/context";
import { createClient } from "@/lib/supabase/server";
import { AppointmentManager, type AppointmentRow } from "@/components/appointments/appointment-manager";

export const metadata: Metadata = { title: "Appointments" };

export default async function AppointmentsPage() {
  const { active } = await getBusinessContext();

  if (!active) {
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Appointments" description="Schedule and track customer appointments." />
        <EmptyState icon={CalendarDays} title="No business" description="Create or select a business first." />
      </div>
    );
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("appointments")
    .select("id, customer_name, customer_phone, starts_at, ends_at, status, notes")
    .eq("business_id", active.businessId)
    .order("starts_at", { ascending: true })
    .limit(200);

  const canWrite = active.role === "owner" || active.role === "admin";

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title="Appointments" description="Your schedule. Owner/admin can manage." />
      <AppointmentManager
        appointments={(data ?? []) as AppointmentRow[]}
        canWrite={canWrite}
        timezone={active.timezone}
        now={Date.now() /* eslint-disable-line react-hooks/purity -- server component runs per request */}
      />
    </div>
  );
}
