"use server";

import { createClient } from "@/lib/supabase/server";
import { getBusinessContext } from "@/lib/business/context";
import {
  computeNextSortOrder,
  createFaqSchema,
  updateFaqSchema,
  moveFaqSchema,
  deleteFaqSchema,
} from "./schemas";

export type FaqActionResult = { ok?: true; error?: string };

const WRITE_ROLES = new Set(["owner", "admin"]);

function canWrite(role: string | undefined): boolean {
  return !!role && WRITE_ROLES.has(role);
}

function dbError(error: { message?: string } | null): FaqActionResult {
  return { error: error?.message ?? "Database error." };
}

export async function createFaq(input: {
  question: string;
  answer: string;
}): Promise<FaqActionResult> {
  const parsed = createFaqSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { data: last } = await supabase
    .from("business_faqs")
    .select("sort_order")
    .eq("business_id", active.businessId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { error } = await supabase.from("business_faqs").insert({
    business_id: active.businessId,
    question: parsed.data.question,
    answer: parsed.data.answer,
    sort_order: computeNextSortOrder(last?.sort_order),
  });
  return error ? dbError(error) : { ok: true };
}

export async function updateFaq(input: {
  id: string;
  question: string;
  answer: string;
  isActive: boolean;
}): Promise<FaqActionResult> {
  const parsed = updateFaqSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("business_faqs")
    .update({
      question: parsed.data.question,
      answer: parsed.data.answer,
      is_active: parsed.data.isActive,
    })
    .eq("id", parsed.data.id)
    .eq("business_id", active.businessId);
  return error ? dbError(error) : { ok: true };
}

export async function toggleFaq(id: string): Promise<FaqActionResult> {
  // Toggle is implemented via updateFaq semantics but only flips is_active;
  // kept separate so the UI can call it without resubmitting text.
  const parsed = deleteFaqSchema.pick({ id: true }).safeParse({ id });
  if (!parsed.success) return { error: "Invalid FAQ ID." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { data: row, error: readError } = await supabase
    .from("business_faqs")
    .select("is_active")
    .eq("id", parsed.data.id)
    .eq("business_id", active.businessId)
    .single();
  if (readError || !row) return { error: "FAQ not found." };

  const { error } = await supabase
    .from("business_faqs")
    .update({ is_active: !row.is_active })
    .eq("id", parsed.data.id)
    .eq("business_id", active.businessId);
  return error ? dbError(error) : { ok: true };
}

export async function moveFaq(input: {
  id: string;
  direction: "up" | "down";
}): Promise<FaqActionResult> {
  const parsed = moveFaqSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid input." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { data: faqs, error } = await supabase
    .from("business_faqs")
    .select("id, sort_order")
    .eq("business_id", active.businessId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) return dbError(error);
  if (!faqs || faqs.length < 2) return { ok: true }; // nothing to reorder

  const idx = faqs.findIndex((f) => f.id === parsed.data.id);
  if (idx === -1) return { error: "FAQ not found." };
  const swapIdx = parsed.data.direction === "up" ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= faqs.length) return { ok: true }; // already at edge

  // Swap sort_order values between the two rows (same business, RLS-scoped).
  const a = faqs[idx];
  const b = faqs[swapIdx];
  const { error: e1 } = await supabase
    .from("business_faqs")
    .update({ sort_order: b.sort_order })
    .eq("id", a.id)
    .eq("business_id", active.businessId);
  if (e1) return dbError(e1);
  const { error: e2 } = await supabase
    .from("business_faqs")
    .update({ sort_order: a.sort_order })
    .eq("id", b.id)
    .eq("business_id", active.businessId);
  return e2 ? dbError(e2) : { ok: true };
}

export async function deleteFaq(id: string): Promise<FaqActionResult> {
  const parsed = deleteFaqSchema.safeParse({ id });
  if (!parsed.success) return { error: "Invalid FAQ ID." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("business_faqs")
    .delete()
    .eq("id", parsed.data.id)
    .eq("business_id", active.businessId);
  return error ? dbError(error) : { ok: true };
}
