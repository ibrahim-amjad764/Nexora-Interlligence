/**
 * WhatsApp connection lifecycle — disconnect / remove orchestration.
 *
 * Mirrors connect.ts: NO runtime imports so it can be unit-tested in plain
 * Node with injected dependencies. The "use server" actions in actions.ts
 * supply the user-scoped Supabase client and validated input.
 *
 * Security model:
 *  - userId comes from server-side claims, never client input.
 *  - The RPC functions remain the AUTHORITY for owner/admin authorization —
 *    this layer only maps their errcodes to safe messages.
 *  - The user-scoped client is required (auth.uid() must be populated);
 *    service-role must NEVER be used here.
 *  - Disconnect preserves the row + Vault secret; remove deletes both
 *    atomically inside remove_whatsapp_connection.
 *  - Neither action calls Meta APIs. Removing a local connection does NOT
 *    unsubscribe the Meta app from the WABA — intentionally deferred.
 */

export type LifecycleRpcFn = (
  fn: string,
  args: Record<string, unknown>
) => Promise<{ error: { code?: string; message?: string } | null }>;

export type LifecycleResult = { ok: true } | { ok: false; error: string };

function lifecycleErrorMessage(error: { code?: string; message?: string }): string {
  const code = error.code ?? "";
  const msg = error.message ?? "";
  if (code === "28000" || msg.includes("Not authenticated")) {
    return "Your session has expired. Please sign in again.";
  }
  if (code === "P0002" || msg.includes("Connection not found")) {
    return "WhatsApp connection not found.";
  }
  if (code === "42501" || msg.includes("Only owners and admins")) {
    return "Only owners and admins can manage WhatsApp connections.";
  }
  if (code === "22023") {
    return "The requested connection change is not allowed.";
  }
  return "Could not update the WhatsApp connection. Please try again.";
}

async function runLifecycleRpc(args: {
  userId: string | null;
  connectionId: string;
  rpc: LifecycleRpcFn;
  rpcName: string;
  rpcArgs: Record<string, unknown>;
}): Promise<LifecycleResult> {
  if (!args.userId) {
    return { ok: false, error: "You must be signed in." };
  }

  const { error } = await args.rpc(args.rpcName, args.rpcArgs);
  if (error) {
    return { ok: false, error: lifecycleErrorMessage(error) };
  }
  return { ok: true };
}

/**
 * Marks a connection 'disconnected' via set_whatsapp_connection_status.
 * The row and its Vault secret are preserved; webhook ingestion for the
 * phone number stops because ingest_whatsapp_message requires status='active'.
 */
export function disconnectWhatsAppConnection(args: {
  userId: string | null;
  connectionId: string;
  rpc: LifecycleRpcFn;
}): Promise<LifecycleResult> {
  return runLifecycleRpc({
    ...args,
    rpcName: "set_whatsapp_connection_status",
    rpcArgs: { p_connection_id: args.connectionId, p_status: "disconnected" },
  });
}

/**
 * Deletes a connection AND its Vault secret atomically via
 * remove_whatsapp_connection. Does NOT unsubscribe the Meta app from the
 * WABA — that requires the stored token and is deferred to a later phase.
 */
export function removeWhatsAppConnection(args: {
  userId: string | null;
  connectionId: string;
  rpc: LifecycleRpcFn;
}): Promise<LifecycleResult> {
  return runLifecycleRpc({
    ...args,
    rpcName: "remove_whatsapp_connection",
    rpcArgs: { p_connection_id: args.connectionId },
  });
}
