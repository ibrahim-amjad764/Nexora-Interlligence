"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { handoffConversation, resumeAiConversation } from "@/lib/whatsapp/actions";

export function HandoffButton({
  conversationId,
  handoffStatus,
  canWrite,
}: {
  conversationId: string;
  handoffStatus: string;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!canWrite) return null;

  const isHuman = handoffStatus === "human";

  return (
    <div className="flex items-center gap-2">
      <Button
        size="sm"
        variant={isHuman ? "default" : "outline"}
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const r = isHuman
              ? await resumeAiConversation(conversationId)
              : await handoffConversation(conversationId);
            if (r.error) setError(r.error);
            else router.refresh();
          })
        }
      >
        {isHuman ? "Resume AI" : "Hand off to human"}
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  );
}
