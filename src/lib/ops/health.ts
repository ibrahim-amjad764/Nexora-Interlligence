/**
 * Ops health evaluation (Phase 8 M1) — pure, DI-testable core.
 * Returns safe operational status only: no tokens, wa_ids, or message bodies.
 */

export const HEARTBEAT_STALE_MS = 90_000;

export type OpsHealthInput = {
  lastBeat: string | null;          // worker_heartbeat.beat_at ISO or null
  queueCounts: { status: string; count: number }[];
  supabaseReachable: boolean;
  now?: number;
};

export type OpsHealthResult = {
  healthy: boolean;
  status: number;
  body: {
    status: "ok" | "degraded";
    worker: { lastBeat: string | null; stale: boolean };
    queue: Record<string, number>;
    supabase: { reachable: boolean };
  };
};

export function evaluateOpsHealth(input: OpsHealthInput): OpsHealthResult {
  const now = input.now ?? Date.now();
  const beatMs = input.lastBeat ? new Date(input.lastBeat).getTime() : NaN;
  const stale = !Number.isFinite(beatMs) || now - beatMs > HEARTBEAT_STALE_MS;

  const queue: Record<string, number> = {};
  for (const q of input.queueCounts) queue[q.status] = q.count;

  const failed = queue.failed ?? 0;
  const healthy = !stale && input.supabaseReachable && failed === 0;

  return {
    healthy,
    status: healthy ? 200 : 503,
    body: {
      status: healthy ? "ok" : "degraded",
      worker: { lastBeat: input.lastBeat, stale },
      queue,
      supabase: { reachable: input.supabaseReachable },
    },
  };
}
