"use server";

import { createClient } from "@/lib/supabase/server";
import { getBusinessContext } from "@/lib/business/context";
import { createProductSchema, updateProductSchema, productIdSchema } from "./schemas";

export type ProductActionResult = { ok?: true; error?: string };

const WRITE_ROLES = new Set(["owner", "admin"]);

function canWrite(role: string | undefined): boolean {
  return !!role && WRITE_ROLES.has(role);
}

function dbError(error: { message?: string } | null): ProductActionResult {
  return { error: error?.message ?? "Database error." };
}

function payload(d: {
  name: string;
  description?: string;
  price?: number | null;
  currency: string;
}) {
  return {
    name: d.name,
    description: d.description?.trim() ? d.description.trim() : null,
    price: d.price ?? null,
    currency: d.currency,
  };
}

export async function createProduct(input: {
  name: string;
  description?: string;
  price?: number | null;
  currency?: string;
}): Promise<ProductActionResult> {
  const parsed = createProductSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { error } = await supabase.from("products").insert({
    business_id: active.businessId,
    ...payload(parsed.data),
  });
  return error ? dbError(error) : { ok: true };
}

export async function updateProduct(input: {
  id: string;
  name: string;
  description?: string;
  price?: number | null;
  currency: string;
  isActive: boolean;
}): Promise<ProductActionResult> {
  const parsed = updateProductSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("products")
    .update({ ...payload(parsed.data), is_active: parsed.data.isActive })
    .eq("id", parsed.data.id)
    .eq("business_id", active.businessId);
  return error ? dbError(error) : { ok: true };
}

export async function toggleProduct(id: string): Promise<ProductActionResult> {
  const parsed = productIdSchema.safeParse(id);
  if (!parsed.success) return { error: "Invalid product ID." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { data: row, error: readError } = await supabase
    .from("products")
    .select("is_active")
    .eq("id", parsed.data)
    .eq("business_id", active.businessId)
    .single();
  if (readError || !row) return { error: "Product not found." };

  const { error } = await supabase
    .from("products")
    .update({ is_active: !row.is_active })
    .eq("id", parsed.data)
    .eq("business_id", active.businessId);
  return error ? dbError(error) : { ok: true };
}

export async function deleteProduct(id: string): Promise<ProductActionResult> {
  const parsed = productIdSchema.safeParse(id);
  if (!parsed.success) return { error: "Invalid product ID." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("products")
    .delete()
    .eq("id", parsed.data)
    .eq("business_id", active.businessId);
  return error ? dbError(error) : { ok: true };
}
