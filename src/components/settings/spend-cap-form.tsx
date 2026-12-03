"use client";

import { useState, useTransition } from "react";
import { updateAiSpendCap } from "@/lib/business/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function SpendCapForm({
  businessId,
  currentCap,
}: {
  businessId: string;
  currentCap: number | null;
}) {
  const [cap, setCap] = useState(currentCap === null ? "" : String(currentCap));
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      className="space-y-3"
      action={(fd) =>
        startTransition(async () => {
          const res = await updateAiSpendCap(fd);
          setMessage(res.error ?? (res.saved ? "Saved." : null));
        })
      }
    >
      <input type="hidden" name="business_id" value={businessId} />
      <div className="space-y-1">
        <Label htmlFor="ai-spend-cap">Monthly AI spend cap (USD)</Label>
        <Input
          id="ai-spend-cap"
          name="cap"
          type="number"
          min="0"
          step="0.01"
          placeholder="Unlimited"
          value={cap}
          onChange={(e) => setCap(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Leave empty for no limit. When the cap is reached, AI replies pause
          until the next calendar month.
        </p>
      </div>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Saving…" : "Save cap"}
      </Button>
      {message && <p className="text-sm text-muted-foreground">{message}</p>}
    </form>
  );
}
