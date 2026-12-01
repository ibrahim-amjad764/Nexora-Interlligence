import type { Metadata } from "next";
import { CalendarDays } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";

export const metadata: Metadata = { title: "Appointments" };

export default function AppointmentsPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Appointments"
        description="Bookings made by your assistant through WhatsApp."
      />
      <EmptyState
        icon={CalendarDays}
        title="No appointments yet"
        description="Once calendar integration is connected, the assistant will be able to schedule appointments for you."
      />
    </div>
  );
}
