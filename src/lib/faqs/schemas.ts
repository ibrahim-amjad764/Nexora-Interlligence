import { z } from "zod";

export const faqIdSchema = z.string().uuid("Invalid FAQ ID.");

export const createFaqSchema = z.object({
  question: z.string().trim().min(1, "Question is required.").max(300),
  answer: z.string().trim().min(1, "Answer is required.").max(2000),
});

export const updateFaqSchema = z.object({
  id: faqIdSchema,
  question: z.string().trim().min(1).max(300),
  answer: z.string().trim().min(1).max(2000),
  isActive: z.boolean(),
});

export const moveFaqSchema = z.object({
  id: faqIdSchema,
  direction: z.enum(["up", "down"]),
});

export const deleteFaqSchema = z.object({ id: faqIdSchema });

/** Next append position: first FAQ -> 0, then max+1. */
export function computeNextSortOrder(currentMax: number | null | undefined): number {
  return (currentMax ?? -1) + 1;
}
