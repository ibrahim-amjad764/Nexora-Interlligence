/** P5.2 tests — FAQ zod schemas. Run: node test-faqs.mjs */
import {
  computeNextSortOrder, createFaqSchema, updateFaqSchema, moveFaqSchema, deleteFaqSchema, faqIdSchema,
} from "./src/lib/faqs/schemas.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}
const UUID = "123e4567-e89b-42d3-a456-426614174000";

console.log("== createFaqSchema ==");
check("valid create", createFaqSchema.safeParse({ question: "Hours?", answer: "9-6" }).success);
check("empty question rejected", !createFaqSchema.safeParse({ question: "  ", answer: "a" }).success);
check("empty answer rejected", !createFaqSchema.safeParse({ question: "q", answer: "" }).success);
check("question >300 rejected", !createFaqSchema.safeParse({ question: "x".repeat(301), answer: "a" }).success);
check("answer >2000 rejected", !createFaqSchema.safeParse({ question: "q", answer: "x".repeat(2001) }).success);
check("trims whitespace", createFaqSchema.safeParse({ question: "  q  ", answer: "  a  " }).data?.question === "q");

console.log("== updateFaqSchema ==");
check("valid update", updateFaqSchema.safeParse({ id: UUID, question: "q", answer: "a", isActive: true }).success);
check("bad uuid rejected", !updateFaqSchema.safeParse({ id: "nope", question: "q", answer: "a", isActive: false }).success);
check("missing isActive rejected", !updateFaqSchema.safeParse({ id: UUID, question: "q", answer: "a" }).success);

console.log("== moveFaqSchema / deleteFaqSchema / faqIdSchema ==");
check("move up ok", moveFaqSchema.safeParse({ id: UUID, direction: "up" }).success);
check("move down ok", moveFaqSchema.safeParse({ id: UUID, direction: "down" }).success);
check("move bad direction rejected", !moveFaqSchema.safeParse({ id: UUID, direction: "left" }).success);
check("delete ok", deleteFaqSchema.safeParse({ id: UUID }).success);
check("faqIdSchema uuid", faqIdSchema.safeParse(UUID).success && !faqIdSchema.safeParse("x").success);

console.log("== computeNextSortOrder ==");
check("null -> 0", computeNextSortOrder(null) === 0);
check("undefined -> 0", computeNextSortOrder(undefined) === 0);
check("5 -> 6", computeNextSortOrder(5) === 6);
check("negative treated as empty", computeNextSortOrder(-1) === 0);

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
