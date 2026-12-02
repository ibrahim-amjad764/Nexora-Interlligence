"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { sendManualReply } from "@/lib/conversations/actions";

const MAX = 4096;

export function ReplyComposer({
  conversationId,
  handoffStatus,
}: {
  conversationId: string;
  handoffStatus: string;
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="space-y-2">
      {handoffStatus === "ai" && (
        <p className="text-xs text-muted-foreground">
          AI is handling this thread — sending will hand it off to a human.
        </p>
      )}
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value.slice(0, MAX))}
        rows={2}
        maxLength={MAX}
        placeholder="Type a reply…"
        className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
      />
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">{body.length}/{MAX}</span>
        <Button
          size="sm"
          disabled={pending || !body.trim()}
          onClick={() =>
            startTransition(async () => {
              setError(null);
              const r = await sendManualReply({ conversationId, body });
              if (r.error) setError(r.error);
              else {
                setBody("");
                router.refresh();
              }
            })
          }
        >
          {pending ? "Sending…" : "Send"}
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
