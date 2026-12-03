import type { Metadata } from "next";
import { Settings } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business/context";
import { createClient } from "@/lib/supabase/server";
import { SpendCapForm } from "@/components/settings/spend-cap-form";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { active } = await getBusinessContext();

  if (!active) {
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Settings" description="Business preferences and assistant configuration." />
        <EmptyState icon={Settings} title="No business" description="Create or select a business first." />
      </div>
    );
  }

  const supabase = await createClient();
  const { data: conn } = await supabase
    .from("whatsapp_connections")
    .select("status, display_phone_number, created_at")
    .eq("business_id", active.businessId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: settings } = await supabase
    .from("business_settings")
    .select("ai_monthly_spend_cap_usd")
    .eq("business_id", active.businessId)
    .maybeSingle();
  const spendCap =
    settings?.ai_monthly_spend_cap_usd === null ||
    settings?.ai_monthly_spend_cap_usd === undefined
      ? null
      : Number(settings.ai_monthly_spend_cap_usd);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title="Settings" description="Business details and WhatsApp connection status." />

      <Card>
        <CardHeader><CardTitle>Business</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          <p><span className="text-muted-foreground">Name:</span> {active.name}</p>
          <p><span className="text-muted-foreground">Timezone:</span> {active.timezone}</p>
          <p><span className="text-muted-foreground">Your role:</span> {active.role}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>AI assistant</CardTitle></CardHeader>
        <CardContent>
          <SpendCapForm businessId={active.businessId} currentCap={spendCap} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>WhatsApp</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          {conn ? (
            <>
              <p><span className="text-muted-foreground">Status:</span> {conn.status}</p>
              {conn.display_phone_number && (
                <p><span className="text-muted-foreground">Number:</span> {conn.display_phone_number}</p>
              )}
            </>
          ) : (
            <p className="text-muted-foreground">No WhatsApp number connected yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
