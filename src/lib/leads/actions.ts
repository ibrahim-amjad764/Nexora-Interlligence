"use server";

import { createClient } from "@/lib/supabase/server";
import { getBusinessContext } from "@/lib/business/context";
import {
  createLeadSchema,
  updateLeadSchema,
  setLeadStatusSchema,
  leadIdSchema,
} from "./schemas";

export type LeadActionResult = { ok?: true; error?: string };

const WRITE_ROLES = new Set(["owner", "admin"]);
const canWrite = (role: string | undefined) => !!role && WRITE_ROLES.has(role);
const dbError = (e: { message?: string } | null): LeadActionResult => ({ error: e?.message ?? "Database error." });

function payload(d: {
  name: string; phone?: string; email?: string; notes?: string;
  status: string; contactId?: string;
}) {
  return {
    name: d.name,
    phone: d.phone?.trim() || null,
    email: d.email?.trim().toLowerCase() || null,
    notes: d.notes?.trim() || null,
    status: d.status,
    contact_id: d.contactId?.trim() || null,
  };
}

async function verifyContact(
  supabase: Awaited<ReturnType<typeof createClient>>,
  businessId: string,
  contactId: string
): Promise<boolean> {
  const { data } = await supabase
    .from("whatsapp_contacts")
    .select("id")
    .eq("id", contactId)
    .eq("business_id", businessId)
    .maybeSingle();
  return !!data;
}

export async function createLead(input: {
  name: string; phone?: string; email?: string; notes?: string;
  status?: string; contactId?: string;
}): Promise<LeadActionResult> {
  const parsed = createLeadSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const d = parsed.data;
  if (d.contactId && !(await verifyContact(supabase, active.businessId, d.contactId))) {
    return { error: "Linked contact not found." };
  }

  const { error } = await supabase.from("leads").insert({
    business_id: active.businessId,
    ...payload({ ...d, status: d.status }),
  });
  return error ? dbError(error) : { ok: true };
}

export async function updateLead(input: {
  id: string; name: string; phone?: string; email?: string; notes?: string;
  status: string; contactId?: string;
}): Promise<LeadActionResult> {
  const parsed = updateLeadSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const d = parsed.data;
  if (d.contactId && !(await verifyContact(supabase, active.businessId, d.contactId))) {
    return { error: "Linked contact not found." };
  }

  const { error } = await supabase
    .from("leads")
    .update(payload(d))
    .eq("id", d.id)
    .eq("business_id", active.businessId);
  return error ? dbError(error) : { ok: true };
}

export async function setLeadStatus(input: { id: string; status: string }): Promise<LeadActionResult> {
  const parsed = setLeadStatusSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid input." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("leads")
    .update({ status: parsed.data.status })
    .eq("id", parsed.data.id)
    .eq("business_id", active.businessId);
  return error ? dbError(error) : { ok: true };
}

export async function deleteLead(id: string): Promise<LeadActionResult> {
  const parsed = leadIdSchema.safeParse(id);
  if (!parsed.success) return { error: "Invalid lead ID." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("leads")
    .delete()
    .eq("id", parsed.data)
    .eq("business_id", active.businessId);
  return error ? dbError(error) : { ok: true };
}
