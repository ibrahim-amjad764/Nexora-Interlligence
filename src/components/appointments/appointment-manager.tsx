"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  createAppointment, updateAppointment, setAppointmentStatus, deleteAppointment,
} from "@/lib/appointments/actions";
import { APPOINTMENT_STATUSES } from "@/lib/appointments/schemas";

export type AppointmentRow = {
  id: string;
  customer_name: string;
  customer_phone: string | null;
  starts_at: string;
  ends_at: string;
  status: string;
  notes: string | null;
};

const toLocal = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function AppointmentManager({
  appointments: initial, canWrite, timezone, now,
}: { appointments: AppointmentRow[]; canWrite: boolean; timezone: string; now: number }) {
  const appointments = initial;
  const upcoming = appointments.filter((a) => new Date(a.starts_at).getTime() >= now && a.status === "scheduled");
  const rest = appointments.filter((a) => !upcoming.includes(a));

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [notes, setNotes] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState({ customerName: "", customerPhone: "", startsAt: "", endsAt: "", notes: "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(fn: () => Promise<{ ok?: true; error?: string }>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      const r = await fn();
      if (r.error) setError(r.error);
      after?.();
    });
  }
  const refresh = () => window.location.reload();
  const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { timeZone: timezone, dateStyle: "medium", timeStyle: "short" });

  function overlaps(startsIso: string, endsIso: string, excludeId?: string) {
    const s = new Date(startsIso).getTime(), e = new Date(endsIso).getTime();
    return appointments.some((a) => a.id !== excludeId && a.status === "scheduled" &&
      new Date(a.starts_at).getTime() < e && new Date(a.ends_at).getTime() > s);
  }

  return (
    <div className="space-y-4">
      {canWrite && (
        <Card>
          <CardContent className="grid gap-3 pt-6 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="a-name">Customer name</Label>
              <Input id="a-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="a-phone">Phone</Label>
              <Input id="a-phone" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={32} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="a-start">Starts</Label>
              <Input id="a-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="a-end">Ends</Label>
              <Input id="a-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="a-notes">Notes</Label>
              <textarea id="a-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} rows={2}
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50" />
            </div>
            <div className="sm:col-span-2">
              <Button disabled={pending || !name.trim() || !start || !end}
                onClick={() => run(() => createAppointment({
                  customerName: name, customerPhone: phone, notes,
                  startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(),
                }), () => { setName(""); setPhone(""); setStart(""); setEnd(""); setNotes(""); refresh(); })}>
                Add appointment
              </Button>
              {start && end && new Date(end) <= new Date(start) && (
                <p className="mt-1 text-xs text-destructive">End must be after start.</p>
              )}
              {start && end && new Date(end) > new Date(start) && overlaps(new Date(start).toISOString(), new Date(end).toISOString()) && (
                <p className="mt-1 text-xs text-amber-600">Warning: overlaps an existing scheduled appointment.</p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}

      {appointments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No appointments yet.</p>
      ) : (
        <>
          <h3 className="text-sm font-medium text-muted-foreground">Upcoming</h3>
          <AppointmentList items={upcoming} editingId={editingId} setEditingId={setEditingId} edit={edit} setEdit={setEdit}
            canWrite={canWrite} pending={pending} run={run} refresh={refresh} fmt={fmt} />
          <h3 className="text-sm font-medium text-muted-foreground pt-2">Past / other</h3>
          <AppointmentList items={rest} editingId={editingId} setEditingId={setEditingId} edit={edit} setEdit={setEdit}
            canWrite={canWrite} pending={pending} run={run} refresh={refresh} fmt={fmt} />
        </>
      )}
    </div>
  );
}

function AppointmentList({ items, editingId, setEditingId, edit, setEdit, canWrite, pending, run, refresh, fmt }: {
  items: AppointmentRow[]; editingId: string | null;
  setEditingId: (v: string | null) => void;
  edit: { customerName: string; customerPhone: string; startsAt: string; endsAt: string; notes: string };
  setEdit: (v: typeof edit) => void;
  canWrite: boolean; pending: boolean;
  run: (fn: () => Promise<{ ok?: true; error?: string }>, after?: () => void) => void;
  refresh: () => void; fmt: (iso: string) => string;
}) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">None.</p>;
  return (
    <ul className="space-y-3">
      {items.map((a) => (
        <li key={a.id}>
          <Card>
            <CardContent className="space-y-2 pt-6">
              {editingId === a.id ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input value={edit.customerName} onChange={(e) => setEdit({ ...edit, customerName: e.target.value })} maxLength={120} />
                  <Input value={edit.customerPhone} onChange={(e) => setEdit({ ...edit, customerPhone: e.target.value })} maxLength={32} />
                  <Input type="datetime-local" value={edit.startsAt} onChange={(e) => setEdit({ ...edit, startsAt: e.target.value })} />
                  <Input type="datetime-local" value={edit.endsAt} onChange={(e) => setEdit({ ...edit, endsAt: e.target.value })} />
                  <textarea value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} maxLength={2000} rows={2}
                    className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm sm:col-span-2" />
                  <div className="flex gap-2 sm:col-span-2">
                    <Button size="sm" disabled={pending}
                      onClick={() => run(() => updateAppointment({
                        id: a.id, customerName: edit.customerName, customerPhone: edit.customerPhone, notes: edit.notes,
                        startsAt: new Date(edit.startsAt).toISOString(), endsAt: new Date(edit.endsAt).toISOString(),
                        status: a.status,
                      }), () => { setEditingId(null); refresh(); })}>
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium">{a.customer_name}</p>
                      <p className="text-xs text-muted-foreground">
                        {fmt(a.starts_at)} → {fmt(a.ends_at)}{a.customer_phone ? ` · ${a.customer_phone}` : ""}
                      </p>
                      {a.notes && <p className="text-sm text-muted-foreground whitespace-pre-wrap">{a.notes}</p>}
                    </div>
                    <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-xs">{a.status}</span>
                  </div>
                  {canWrite && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <select className="rounded-md border border-input bg-transparent px-2 py-1 text-xs" value={a.status}
                        disabled={pending}
                        onChange={(e) => run(() => setAppointmentStatus({ id: a.id, status: e.target.value }), refresh)}>
                        {APPOINTMENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                      <Button size="sm" variant="outline" disabled={pending}
                        onClick={() => { setEditingId(a.id); setEdit({
                          customerName: a.customer_name, customerPhone: a.customer_phone ?? "",
                          startsAt: toLocal(a.starts_at), endsAt: toLocal(a.ends_at), notes: a.notes ?? "",
                        }); }}>
                        Edit
                      </Button>
                      <Button size="sm" variant="destructive" disabled={pending}
                        onClick={() => run(() => deleteAppointment(a.id), refresh)}>
                        Delete
                      </Button>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}
