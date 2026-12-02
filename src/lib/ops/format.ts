/**
 * P5.4 operational helpers — safe, non-sensitive status/error formatting.
 * Pure functions; never surface tokens, secret IDs, or customer payloads.
 */

/** Human-readable guidance for a WhatsApp connection status. */
export function connectionGuidance(status: string | null | undefined): string {
  switch (status) {
    case "active":
      return "Connected and receiving messages.";
    case "pending":
      return "Waiting for the first WhatsApp message to activate.";
    case "disconnected":
      return "Disconnected. Re-connect with a valid access token to resume.";
    case "error":
      return "Connection error — the stored token may be invalid or expired. Re-connect to refresh credentials.";
    default:
      return "No WhatsApp connection.";
  }
}

/** Safe one-line description for an ai_jobs last_error enum reason. */
export function describeJobError(reason: string | null | undefined): string {
  switch (reason) {
    case "invalid_token":
    case "invalid_key":
      return "Authentication failed — check API credentials.";
    case "payment_required":
      return "Provider account has insufficient credits.";
    case "rate_limited":
      return "Provider rate limit reached — will retry.";
    case "timeout":
    case "network_error":
      return "Temporary connectivity issue — will retry.";
    case "provider_error":
      return "AI/WhatsApp provider server error.";
    case "undeliverable":
      return "Message could not be delivered (24h window or invalid recipient).";
    case "forbidden":
      return "Access denied by provider.";
    case "bad_request":
      return "Request rejected as invalid.";
    case "invalid_response":
      return "Provider returned an unexpected response.";
    case "handoff_active":
      return "Skipped — conversation is handled by a human agent.";
    case "missing_message_context":
    case "missing_send_context":
      return "Required data missing — cannot process.";
    default:
      return reason ? "Processing failed." : "";
  }
}

/** Aggregate ai_jobs rows into safe dashboard counts. */
export function summarizeJobFailures(
  jobs: { status: string; last_error: string | null }[]
): { failed: number; topReasons: { reason: string; count: number }[] } {
  const failed = jobs.filter((j) => j.status === "failed");
  const counts = new Map<string, number>();
  for (const j of failed) {
    const key = j.last_error ?? "unknown";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const topReasons = [...counts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  return { failed: failed.length, topReasons };
}
