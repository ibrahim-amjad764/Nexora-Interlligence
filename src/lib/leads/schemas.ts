import { z } from "zod";

export const leadIdSchema = z.string().uuid("Invalid lead ID.");
export const leadStatusSchema = z.enum(["new", "contacted", "qualified", "converted", "lost"]);
export const LEAD_STATUSES = leadStatusSchema.options;

const opt = (max: number) => z.string().trim().max(max).optional().or(z.literal(""));
const emailSchema = z.string().trim().toLowerCase().email("Invalid email.").max(200).optional().or(z.literal(""));

export const createLeadSchema = z.object({
  name: z.string().trim().min(1, "Name is required.").max(120),
  phone: opt(32),
  email: emailSchema,
  notes: opt(2000),
  status: leadStatusSchema.default("new"),
  contactId: z.string().uuid().optional().or(z.literal("")),
});

export const updateLeadSchema = createLeadSchema.extend({ id: leadIdSchema });

export const setLeadStatusSchema = z.object({
  id: leadIdSchema,
  status: leadStatusSchema,
});
