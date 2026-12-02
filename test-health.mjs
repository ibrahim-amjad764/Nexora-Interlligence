/** Phase 8 M1 tests — ops health evaluator. Run: node test-health.mjs */
import { evaluateOpsHealth, HEARTBEAT_STALE_MS } from "./src/lib/ops/health.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}
const NOW = Date.parse("2026-12-19T12:00:00Z");
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();
const fresh = { lastBeat: iso(5_000), queueCounts: [{ status: "completed", count: 3 }], supabaseReachable: true, now: NOW };

console.log("== healthy ==");
{
  const r = evaluateOpsHealth(fresh);
  check("healthy -> 200 ok", r.healthy && r.status === 200 && r.body.status === "ok");
  check("worker not stale", r.body.worker.stale === false);
  check("queue counts", r.body.queue.completed === 3);
  check("supabase reachable", r.body.supabase.reachable === true);
}

console.log("== stale heartbeat ==");
{
  const r = evaluateOpsHealth({ ...fresh, lastBeat: iso(HEARTBEAT_STALE_MS + 1) });
  check("stale -> 503 degraded", !r.healthy && r.status === 503);
  check("worker.stale true", r.body.worker.stale === true);
}
{
  const r = evaluateOpsHealth({ ...fresh, lastBeat: null });
  check("null beat -> stale", r.body.worker.stale === true && r.status === 503);
}

console.log("== supabase down ==");
{
  const r = evaluateOpsHealth({ ...fresh, supabaseReachable: false });
  check("unreachable -> 503", r.status === 503 && r.body.supabase.reachable === false);
}

console.log("== failed jobs ==");
{
  const r = evaluateOpsHealth({ ...fresh, queueCounts: [{ status: "failed", count: 2 }] });
  check("failed>0 -> 503", r.status === 503);
  check("queue.failed=2", r.body.queue.failed === 2);
}
{
  const r = evaluateOpsHealth({ ...fresh, queueCounts: [{ status: "queued", count: 5 }, { status: "processing", count: 1 }] });
  check("backlog alone not unhealthy", r.healthy === true);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
