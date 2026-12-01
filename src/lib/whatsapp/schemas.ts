import { z } from "zod";

/**
 * Form schema for the WhatsApp connect flow.
 * businessId and userId are deliberately ABSENT — they come from server-side
 * auth context, never from client input.
 */
export const connectWhatsAppSchema = z.object({
  wabaId: z.string().trim().min(1, "WABA ID is required.").max(64),
  phoneNumberId: z.string().trim().min(1, "Phone number ID is required.").max(64),
  // Optional cosmetic field — Meta's canonical display_phone_number is
  // authoritative and this value is never stored.
  displayPhoneNumber: z.string().trim().max(32).optional(),
  accessToken: z
    .string()
    .refine((t) => t.trim().length > 0, "Access token is required.")
    .max(4096, "Access token is too long."),
  tokenExpiresAt: z
    .string()
    .optional()
    .refine(
      (v) => v === undefined || v === "" || !Number.isNaN(Date.parse(v)),
      "Token expiry must be a valid date."
    ),
});

export type ConnectWhatsAppForm = z.infer<typeof connectWhatsAppSchema>;
