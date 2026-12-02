import { z } from "zod";

export const appointmentIdSchema = z.string().uuid("Invalid appointment ID.");
export const appointmentStatusSchema = z.enum(["scheduled", "completed", "cancelled", "no_show"]);
export const APPOINTMENT_STATUSES = appointmentStatusSchema.options;

const opt = (max: number) => z.string().trim().max(max).optional().or(z.literal(""));
const optId = z.string().uuid().optional().or(z.literal(""));

const base = z.object({
  customerName: z.string().trim().min(1, "Name is required.").max(120),
  customerPhone: opt(32),
  startsAt: z.string().datetime({ offset: true }).or(z.string().datetime()),
  endsAt: z.string().datetime({ offset: true }).or(z.string().datetime()),
  status: appointmentStatusSchema.default("scheduled"),
  notes: opt(2000),
  contactId: optId,
  leadId: optId,
});

export const createAppointmentSchema = base;

export const updateAppointmentSchema = base.extend({ id: appointmentIdSchema });

export const setAppointmentStatusSchema = z.object({
  id: appointmentIdSchema,
  status: appointmentStatusSchema,
});

/** Cross-field check applied by callers (kept separate for reuse). */
export function timesValid(startsAt: string, endsAt: string): boolean {
  return new Date(endsAt).getTime() > new Date(startsAt).getTime();
}
