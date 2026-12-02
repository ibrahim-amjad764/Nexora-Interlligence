/** Phase 7 tests — appointment zod schemas. Run: node test-appointments.mjs */
import { createAppointmentSchema, updateAppointmentSchema, setAppointmentStatusSchema, timesValid, appointmentIdSchema } from "./src/lib/appointments/schemas.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}
const UUID = "123e4567-e89b-42d3-a456-426614174000";
const BASE = { customerName: "Ali", startsAt: "2026-12-10T10:00:00Z", endsAt: "2026-12-10T11:00:00Z" };

console.log("== createAppointmentSchema ==");
check("valid minimal", createAppointmentSchema.safeParse(BASE).success);
check("default status=scheduled", createAppointmentSchema.safeParse(BASE).data?.status === "scheduled");
check("valid status no_show", createAppointmentSchema.safeParse({ ...BASE, status: "no_show" }).success);
check("bad status rejected", !createAppointmentSchema.safeParse({ ...BASE, status: "pending" }).success);
check("empty name rejected", !createAppointmentSchema.safeParse({ ...BASE, customerName: " " }).success);
check("bad startsAt rejected", !createAppointmentSchema.safeParse({ ...BASE, startsAt: "not-a-date" }).success);
check("bad contactId rejected", !createAppointmentSchema.safeParse({ ...BASE, contactId: "x" }).success);

console.log("== update/setStatus/id/timesValid ==");
check("update needs id", updateAppointmentSchema.safeParse({ ...BASE, id: UUID }).success);
check("update bad id rejected", !updateAppointmentSchema.safeParse({ ...BASE, id: "x" }).success);
check("setStatus valid", setAppointmentStatusSchema.safeParse({ id: UUID, status: "completed" }).success);
check("setStatus invalid", !setAppointmentStatusSchema.safeParse({ id: UUID, status: "x" }).success);
check("appointmentIdSchema", appointmentIdSchema.safeParse(UUID).success && !appointmentIdSchema.safeParse("x").success);
check("timesValid true", timesValid("2026-12-10T10:00:00Z", "2026-12-10T11:00:00Z") === true);
check("timesValid false equal", timesValid("2026-12-10T10:00:00Z", "2026-12-10T10:00:00Z") === false);
check("timesValid false reversed", timesValid("2026-12-10T11:00:00Z", "2026-12-10T10:00:00Z") === false);

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
