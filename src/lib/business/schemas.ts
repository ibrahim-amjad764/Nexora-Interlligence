import { z } from "zod";

/**
 * Mirrors the database constraint on `businesses.name`
 * (char_length(btrim(name)) between 1 and 120). Trimmed before validation so
 * the value sent to `create_business()` matches what the DB will store.
 */
export const businessSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Business name is required")
    .max(120, "Business name must be at most 120 characters"),
});

export type BusinessInput = z.infer<typeof businessSchema>;
