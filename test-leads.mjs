/** P6.5 tests — lead zod schemas. Run: node test-leads.mjs */
import { createLeadSchema, updateLeadSchema, setLeadStatusSchema, leadStatusSchema, LEAD_STATUSES, leadIdSchema } from "./src/lib/leads/schemas.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}
const UUID = "123e4567-e89b-42d3-a456-426614174000";

console.log("== createLeadSchema ==");
check("valid minimal", createLeadSchema.safeParse({ name: "Ali" }).success);
check("default status=new", createLeadSchema.safeParse({ name: "Ali" }).data?.status === "new");
check("email lowercased", createLeadSchema.safeParse({ name: "a", email: "ALI@X.COM" }).data?.email === "ali@x.com");
check("bad email rejected", !createLeadSchema.safeParse({ name: "a", email: "not-an-email" }).success);
check("bad status rejected", !createLeadSchema.safeParse({ name: "a", status: "won" }).success);
check("valid status", createLeadSchema.safeParse({ name: "a", status: "qualified" }).success);
check("empty name rejected", !createLeadSchema.safeParse({ name: " " }).success);
check("name >120 rejected", !createLeadSchema.safeParse({ name: "x".repeat(121) }).success);
check("notes >2000 rejected", !createLeadSchema.safeParse({ name: "a", notes: "x".repeat(2001) }).success);
check("bad contactId rejected", !createLeadSchema.safeParse({ name: "a", contactId: "nope" }).success);

console.log("== update/setStatus/id ==");
check("update needs id+name", updateLeadSchema.safeParse({ id: UUID, name: "n", status: "new" }).success);
check("setStatus valid", setLeadStatusSchema.safeParse({ id: UUID, status: "converted" }).success);
check("setStatus invalid", !setLeadStatusSchema.safeParse({ id: UUID, status: "x" }).success);
check("statuses list", LEAD_STATUSES.length === 5 && leadStatusSchema.safeParse("lost").success);
check("leadIdSchema", leadIdSchema.safeParse(UUID).success && !leadIdSchema.safeParse("x").success);

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
