import type { Metadata } from "next";
import Link from "next/link";
import { Users } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";
import { Card, CardContent } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business/context";
import { createClient } from "@/lib/supabase/server";
import { conversationLabel, formatRelativeTime } from "@/lib/conversations/format";

export const metadata: Metadata = { title: "Customers" };

export default async function CustomersPage() {
  const { active } = await getBusinessContext();

  if (!active) {
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Customers" description="People who have messaged your WhatsApp number." />
        <EmptyState icon={Users} title="No business" description="Create or select a business first." />
      </div>
    );
  }

  const supabase = await createClient();

  const [{ data: contacts }, { data: convs }] = await Promise.all([
    supabase
      .from("whatsapp_contacts")
      .select("id, wa_id, profile_name, last_message_at")
      .eq("business_id", active.businessId)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("conversations")
      .select("id, contact_id, handoff_status, status")
      .eq("business_id", active.businessId),
  ]);

  const convByContact = new Map((convs ?? []).map((cv) => [cv.contact_id, cv]));

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Customers"
        description="Contacts who have messaged your WhatsApp number."
      />

      {!contacts || contacts.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No customers yet"
          description="Contacts will appear here once they message your connected WhatsApp number."
        />
      ) : (
        <ul className="space-y-2">
          {contacts.map((ct) => {
            const conv = convByContact.get(ct.id);
            const href = conv ? `/conversations?c=${conv.id}` : "/conversations";
            return (
              <li key={ct.id}>
                <Link href={href} className="block">
                  <Card className="transition-colors hover:bg-accent/50">
                    <CardContent className="flex items-center justify-between gap-4 py-4">
                      <div className="min-w-0">
                        <p className="font-medium truncate">
                          {conversationLabel(ct.profile_name, ct.wa_id)}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">{ct.wa_id}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
                        {conv?.handoff_status === "human" && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                            human
                          </span>
                        )}
                        {conv && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                            thread
                          </span>
                        )}
                        <span>{formatRelativeTime(ct.last_message_at)}</span>
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
