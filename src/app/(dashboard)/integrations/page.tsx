import type { Metadata } from "next";
import { Plug } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business/context";
import { createClient } from "@/lib/supabase/server";
import { connectionGuidance, describeJobError, summarizeJobFailures } from "@/lib/ops/format";

export const metadata: Metadata = { title: "Integrations" };

export default async function IntegrationsPage() {
  const { active } = await getBusinessContext();

  if (!active) {
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Integrations" description="Connected services for your business." />
        <EmptyState icon={Plug} title="No business" description="Create or select a business first." />
      </div>
    );
  }

  const supabase = await createClient();

  const [{ data: conn }, { data: jobs }] = await Promise.all([
    supabase
      .from("whatsapp_connections")
      .select("status, display_phone_number, token_expires_at, updated_at")
      .eq("business_id", active.businessId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("ai_jobs")
      .select("status, last_error")
      .eq("business_id", active.businessId)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const summary = summarizeJobFailures(jobs ?? []);
  const needsAttention =
    conn?.status === "error" ||
    conn?.status === "disconnected" ||
    summary.topReasons.some((r) => ["invalid_token", "invalid_key", "payment_required", "undeliverable", "forbidden"].includes(r.reason));

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title="Integrations" description="WhatsApp connection health and AI job status." />

      {needsAttention && (
        <Card className="border-amber-300 bg-amber-50 dark:bg-amber-950/30">
          <CardContent className="pt-6 text-sm">
            Action may be needed: check the WhatsApp connection status below and re-enter a valid access token if it expired.
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>WhatsApp</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          {conn ? (
            <>
              <p><span className="text-muted-foreground">Status:</span> {conn.status}</p>
              <p className="text-muted-foreground">{connectionGuidance(conn.status)}</p>
              {conn.display_phone_number && (
                <p><span className="text-muted-foreground">Number:</span> {conn.display_phone_number}</p>
              )}
              {conn.token_expires_at && (
                <p><span className="text-muted-foreground">Token expires:</span> {new Date(conn.token_expires_at).toLocaleDateString()}</p>
              )}
            </>
          ) : (
            <p className="text-muted-foreground">No WhatsApp number connected yet.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>AI assistant jobs</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {summary.failed === 0 ? (
            <p className="text-muted-foreground">No failed AI jobs in recent activity.</p>
          ) : (
            <>
              <p>{summary.failed} failed job{summary.failed === 1 ? "" : "s"} in the last 50.</p>
              <ul className="list-disc pl-5 space-y-1">
                {summary.topReasons.map((r) => (
                  <li key={r.reason}>
                    {r.count}× {describeJobError(r.reason)}{" "}
                    <span className="text-xs text-muted-foreground">({r.reason})</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
