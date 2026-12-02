import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getBusinessContext } from "@/lib/business/context";
import { evaluateOpsHealth } from "@/lib/ops/health";

/**
 * GET /api/ops/health — protected operational status.
 * Auth: `Authorization: Bearer <OPS_HEALTH_TOKEN>` (env) OR an authenticated
 * session whose active business role is owner/admin.
 * Returns non-sensitive worker/queue/supabase status; 503 when degraded.
 */
export async function GET(request: NextRequest) {
  const authed = await isAuthorized(request);
  if (!authed) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createClient();
  let lastBeat: string | null = null;
  let reachable = true;
  const queueCounts: { status: string; count: number }[] = [];

  try {
    const { data: hb } = await supabase
      .from("worker_heartbeat")
      .select("beat_at")
      .eq("id", 1)
      .maybeSingle();
    lastBeat = hb?.beat_at ?? null;
  } catch {
    reachable = false;
  }

  try {
    // ai_jobs is member-SELECT RLS — ops caller is owner/admin so counts are
    // scoped to their businesses only; acceptable for health signal.
    const { data: jobs } = await supabase
      .from("ai_jobs")
      .select("status")
      .limit(500);
    const counts = new Map<string, number>();
    for (const j of jobs ?? []) counts.set(j.status, (counts.get(j.status) ?? 0) + 1);
    for (const [status, count] of counts) queueCounts.push({ status, count });
  } catch {
    /* queue read failure is non-fatal for liveness */
  }

  const result = evaluateOpsHealth({ lastBeat, queueCounts, supabaseReachable: reachable });
  return NextResponse.json(result.body, { status: result.status });
}

async function isAuthorized(request: NextRequest): Promise<boolean> {
  const token = process.env.OPS_HEALTH_TOKEN;
  const header = request.headers.get("authorization");
  if (token && header === `Bearer ${token}`) return true;

  try {
    const { active } = await getBusinessContext();
    return !!active && (active.role === "owner" || active.role === "admin");
  } catch {
    return false;
  }
}
