/** P5.4 tests — ops status/error formatting. Run: node test-ops.mjs */
import { connectionGuidance, describeJobError, summarizeJobFailures } from "./src/lib/ops/format.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}

console.log("== connectionGuidance ==");
check("active", connectionGuidance("active").includes("Connected"));
check("pending", connectionGuidance("pending").includes("Waiting"));
check("disconnected -> reconnect", connectionGuidance("disconnected").includes("Re-connect"));
check("error -> token hint", connectionGuidance("error").toLowerCase().includes("token"));
check("unknown -> no connection", connectionGuidance(null).includes("No WhatsApp"));

console.log("== describeJobError ==");
check("invalid_token mapped", describeJobError("invalid_token").includes("Authentication"));
check("handoff_active mapped", describeJobError("handoff_active").includes("human"));
check("unknown reason -> generic", describeJobError("weird_new_code") === "Processing failed.");
check("null -> empty", describeJobError(null) === "");
check("never leaks raw payload", !describeJobError("invalid_token").includes("sk-"));

console.log("== summarizeJobFailures ==");
{
  const jobs = [
    { status: "failed", last_error: "invalid_token" },
    { status: "failed", last_error: "invalid_token" },
    { status: "failed", last_error: "rate_limited" },
    { status: "completed", last_error: null },
    { status: "generated", last_error: null },
    { status: "failed", last_error: null },
  ];
  const s = summarizeJobFailures(jobs);
  check("counts only failed", s.failed === 4);
  check("top reason first", s.topReasons[0].reason === "invalid_token" && s.topReasons[0].count === 2);
  check("null reason grouped", s.topReasons.some(r => r.reason === "unknown" && r.count === 1));
  check("max 3 reasons", s.topReasons.length <= 3);
}
check("empty -> zeros", summarizeJobFailures([]).failed === 0);

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
