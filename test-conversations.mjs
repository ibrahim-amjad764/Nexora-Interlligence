/** P5.3 tests — inbox display helpers. Run: node test-conversations.mjs */
import { formatRelativeTime, conversationLabel } from "./src/lib/conversations/format.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}
const NOW = Date.parse("2026-12-02T12:00:00Z");
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();

console.log("== formatRelativeTime ==");
check("null -> empty", formatRelativeTime(null, NOW) === "");
check("bad -> empty", formatRelativeTime("nope", NOW) === "");
check("<1m just now", formatRelativeTime(iso(30_000), NOW) === "just now");
check("minutes", formatRelativeTime(iso(5 * 60_000), NOW) === "5m ago");
check("hours", formatRelativeTime(iso(3 * 3_600_000), NOW) === "3h ago");
check("days", formatRelativeTime(iso(2 * 86_400_000), NOW) === "2d ago");
check("week+ -> date string", formatRelativeTime(iso(10 * 86_400_000), NOW).length > 0);

console.log("== conversationLabel ==");
check("profile name wins", conversationLabel("Ali", "9715") === "Ali");
check("blank name -> wa_id", conversationLabel("  ", "9715000") === "9715000");
check("nulls -> Unknown", conversationLabel(null, null) === "Unknown contact");

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
