import type { Metadata } from "next";
import Link from "next/link";
import { MessageSquare } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";
import { Card, CardContent } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business/context";
import { createClient } from "@/lib/supabase/server";
import { HandoffButton } from "@/components/conversations/handoff-button";
import { ReplyComposer } from "@/components/conversations/reply-composer";
import { RefreshButton } from "@/components/conversations/refresh-button";
import { formatRelativeTime, conversationLabel } from "@/lib/conversations/format";

export const metadata: Metadata = { title: "Conversations" };

type SearchParams = Promise<{ c?: string }>;

export default async function ConversationsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const { active } = await getBusinessContext();
  const { c: selectedId } = await searchParams;

  if (!active) {
    return (
      <div className="mx-auto max-w-6xl">
        <PageHeader title="Conversations" description="WhatsApp inbox for your business." />
        <EmptyState icon={MessageSquare} title="No business" description="Create or select a business first." />
      </div>
    );
  }

  const supabase = await createClient();

  const { data: convs } = await supabase
    .from("conversations")
    .select("id, contact_id, status, handoff_status, last_message_at, last_message_preview")
    .eq("business_id", active.businessId)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(50);

  const contactIds = [...new Set((convs ?? []).map((c) => c.contact_id))];
  const { data: contacts } = contactIds.length
    ? await supabase
        .from("whatsapp_contacts")
        .select("id, wa_id, profile_name")
        .eq("business_id", active.businessId)
        .in("id", contactIds)
    : { data: [] };

  const contactById = new Map((contacts ?? []).map((ct) => [ct.id, ct]));

  // Validate the selected thread belongs to this business before loading.
  const selected = (convs ?? []).find((cv) => cv.id === selectedId) ?? null;

  const { data: messages } = selected
    ? await supabase
        .from("messages")
        .select("id, direction, body, type, status, created_at")
        .eq("conversation_id", selected.id)
        .eq("business_id", active.businessId)
        .order("meta_timestamp", { ascending: true })
        .limit(100)
    : { data: [] };

  const canWrite = active.role === "owner" || active.role === "admin";

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex items-center justify-between">
        <PageHeader
          title="Conversations"
          description="WhatsApp threads. Hand off a conversation to pause AI replies."
        />
        <RefreshButton />
      </div>

      {!convs || convs.length === 0 ? (
        <EmptyState
          icon={MessageSquare}
          title="No conversations yet"
          description="Incoming WhatsApp messages will appear here once connected."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-[280px_1fr]">
          {/* Thread list */}
          <ul className="space-y-2">
            {convs.map((cv) => {
              const ct = contactById.get(cv.contact_id);
              const active_ = cv.id === selected?.id;
              return (
                <li key={cv.id}>
                  <Link
                    href={`/conversations?c=${cv.id}`}
                    className={`block rounded-md border px-3 py-2 text-sm transition-colors ${
                      active_ ? "border-primary bg-accent" : "hover:bg-accent/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium truncate">
                        {conversationLabel(ct?.profile_name, ct?.wa_id)}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          cv.handoff_status === "human"
                            ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
                            : "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
                        }`}
                      >
                        {cv.handoff_status === "human" ? "human" : "AI"}
                      </span>
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {cv.last_message_preview ?? "—"}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {formatRelativeTime(cv.last_message_at)}
                    </p>
                  </Link>
                </li>
              );
            })}
          </ul>

          {/* Selected thread */}
          <div className="space-y-3">
            {selected ? (
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-medium">
                      {conversationLabel(
                        contactById.get(selected.contact_id)?.profile_name,
                        contactById.get(selected.contact_id)?.wa_id
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      status: {selected.status} · handoff:{" "}
                      {selected.handoff_status === "human" ? "human agent" : "AI assistant"}
                    </p>
                  </div>
                  <HandoffButton
                    conversationId={selected.id}
                    handoffStatus={selected.handoff_status}
                    canWrite={canWrite}
                  />
                </div>

                <Card>
                  <CardContent className="space-y-2 pt-6">
                    {!messages || messages.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No messages in this thread.</p>
                    ) : (
                      messages.map((m) => (
                        <div
                          key={m.id}
                          className={`flex ${m.direction === "outbound" ? "justify-end" : "justify-start"}`}
                        >
                          <div
                            className={`max-w-[75%] rounded-lg px-3 py-2 text-sm ${
                              m.direction === "outbound"
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted"
                            }`}
                          >
                            <p className="whitespace-pre-wrap">
                              {m.body ?? `[${m.type}]`}
                            </p>
                            <p
                              className={`mt-1 text-[10px] ${
                                m.direction === "outbound"
                                  ? "text-primary-foreground/70"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {m.status} · {formatRelativeTime(m.created_at)}
                            </p>
                          </div>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>

                {canWrite && (
                  <ReplyComposer
                    conversationId={selected.id}
                    handoffStatus={selected.handoff_status}
                  />
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Select a conversation to view messages.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
