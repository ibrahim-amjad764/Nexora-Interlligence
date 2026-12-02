import { z } from "zod";

export const productIdSchema = z.string().uuid("Invalid product ID.");

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter code (e.g. USD).");

export const createProductSchema = z.object({
  name: z.string().trim().min(1, "Name is required.").max(120),
  description: z.string().trim().max(1000).optional().or(z.literal("")),
  price: z.number().min(0).max(9999999999.99).nullable().optional(),
  currency: currencySchema.default("USD"),
});

export const updateProductSchema = z.object({
  id: productIdSchema,
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional().or(z.literal("")),
  price: z.number().min(0).max(9999999999.99).nullable().optional(),
  currency: currencySchema,
  isActive: z.boolean(),
});
