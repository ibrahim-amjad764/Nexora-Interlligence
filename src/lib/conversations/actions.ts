"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getBusinessContext } from "@/lib/business/context";
import { sendManualReplyCore } from "./reply";
import { sendWhatsAppText } from "@/lib/whatsapp/send";

const replySchema = z.object({
  conversationId: z.string().uuid("Invalid conversation ID."),
  body: z.string().min(1).max(4096),
});

const WRITE_ROLES = new Set(["owner", "admin"]);

export async function sendManualReply(input: {
  conversationId: string;
  body: string;
}): Promise<{ ok?: true; error?: string }> {
  const parsed = replySchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid message." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!WRITE_ROLES.has(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const result = await sendManualReplyCore(
    {
      rpc: async (fn, args) => {
        const { data, error } = await supabase.rpc(fn, args);
        return { data, error };
      },
      sendText: (i) => sendWhatsAppText(i),
    },
    parsed.data.conversationId,
    parsed.data.body
  );

  if (!result.ok) return { error: result.error };
  return { ok: true };
}
