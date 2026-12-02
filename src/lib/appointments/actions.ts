"use server";

import { createClient } from "@/lib/supabase/server";
import { getBusinessContext } from "@/lib/business/context";
import {
  createAppointmentSchema,
  updateAppointmentSchema,
  setAppointmentStatusSchema,
  appointmentIdSchema,
  timesValid,
} from "./schemas";

export type AppointmentActionResult = { ok?: true; error?: string };

const WRITE_ROLES = new Set(["owner", "admin"]);
const canWrite = (role: string | undefined) => !!role && WRITE_ROLES.has(role);
const dbError = (e: { message?: string } | null): AppointmentActionResult => ({ error: e?.message ?? "Database error." });

type Parsed = {
  customerName: string; customerPhone?: string; startsAt: string; endsAt: string;
  status?: string; notes?: string; contactId?: string; leadId?: string;
};

function payload(d: Parsed) {
  return {
    customer_name: d.customerName,
    customer_phone: d.customerPhone?.trim() || null,
    starts_at: d.startsAt,
    ends_at: d.endsAt,
    status: d.status ?? "scheduled",
    notes: d.notes?.trim() || null,
    contact_id: d.contactId?.trim() || null,
    lead_id: d.leadId?.trim() || null,
  };
}

async function verifyRef(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: "whatsapp_contacts" | "leads",
  businessId: string,
  id: string
): Promise<boolean> {
  const { data } = await supabase.from(table).select("id").eq("id", id).eq("business_id", businessId).maybeSingle();
  return !!data;
}

async function verifyRefs(
  supabase: Awaited<ReturnType<typeof createClient>>,
  businessId: string,
  d: Parsed
): Promise<string | null> {
  if (d.contactId && !(await verifyRef(supabase, "whatsapp_contacts", businessId, d.contactId)))
    return "Linked contact not found.";
  if (d.leadId && !(await verifyRef(supabase, "leads", businessId, d.leadId)))
    return "Linked lead not found.";
  return null;
}

function validate(d: Parsed): AppointmentActionResult | null {
  if (!timesValid(d.startsAt, d.endsAt)) return { error: "End time must be after start time." };
  return null;
}

export async function createAppointment(input: Parsed): Promise<AppointmentActionResult> {
  const parsed = createAppointmentSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const bad = validate(parsed.data);
  if (bad) return bad;

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const refErr = await verifyRefs(supabase, active.businessId, parsed.data);
  if (refErr) return { error: refErr };

  const { error } = await supabase.from("appointments").insert({
    business_id: active.businessId,
    ...payload(parsed.data),
  });
  return error ? dbError(error) : { ok: true };
}

export async function updateAppointment(input: Parsed & { id: string }): Promise<AppointmentActionResult> {
  const parsed = updateAppointmentSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const bad = validate(parsed.data);
  if (bad) return bad;

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const refErr = await verifyRefs(supabase, active.businessId, parsed.data);
  if (refErr) return { error: refErr };

  const { error } = await supabase
    .from("appointments")
    .update(payload(parsed.data))
    .eq("id", parsed.data.id)
    .eq("business_id", active.businessId);
  return error ? dbError(error) : { ok: true };
}

export async function setAppointmentStatus(input: { id: string; status: string }): Promise<AppointmentActionResult> {
  const parsed = setAppointmentStatusSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid input." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("appointments")
    .update({ status: parsed.data.status })
    .eq("id", parsed.data.id)
    .eq("business_id", active.businessId);
  return error ? dbError(error) : { ok: true };
}

export async function deleteAppointment(id: string): Promise<AppointmentActionResult> {
  const parsed = appointmentIdSchema.safeParse(id);
  if (!parsed.success) return { error: "Invalid appointment ID." };

  const { active } = await getBusinessContext();
  if (!active) return { error: "No active business." };
  if (!canWrite(active.role)) return { error: "Owner or admin role required." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("appointments")
    .delete()
    .eq("id", parsed.data)
    .eq("business_id", active.businessId);
  return error ? dbError(error) : { ok: true };
}
