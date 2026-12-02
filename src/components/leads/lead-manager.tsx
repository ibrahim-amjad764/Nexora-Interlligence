"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  createLead, updateLead, setLeadStatus, deleteLead,
} from "@/lib/leads/actions";
import { LEAD_STATUSES } from "@/lib/leads/schemas";

export type LeadRow = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  status: string;
  contact_id: string | null;
};

export function LeadManager({ leads: initial, canWrite }: { leads: LeadRow[]; canWrite: boolean }) {
  const leads = initial;
  const [filter, setFilter] = useState<string>("all");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState({ name: "", phone: "", email: "", notes: "" });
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

  const shown = filter === "all" ? leads : leads.filter((l) => l.status === filter);

  return (
    <div className="space-y-4">
      {canWrite && (
        <Card>
          <CardContent className="grid gap-3 pt-6 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="l-name">Name</Label>
              <Input id="l-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="l-phone">Phone</Label>
              <Input id="l-phone" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={32} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="l-email">Email</Label>
              <Input id="l-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="l-notes">Notes</Label>
              <textarea
                id="l-notes" value={notes} onChange={(e) => setNotes(e.target.value)}
                maxLength={2000} rows={2}
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
              />
            </div>
            <div className="sm:col-span-2">
              <Button disabled={pending || !name.trim()}
                onClick={() => run(() => createLead({ name, phone, email, notes }), () => { setName(""); setPhone(""); setEmail(""); setNotes(""); refresh(); })}>
                Add lead
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex flex-wrap gap-2">
        {["all", ...LEAD_STATUSES].map((s) => (
          <Button key={s} size="sm" variant={filter === s ? "default" : "outline"} onClick={() => setFilter(s)}>
            {s}
          </Button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No leads{filter !== "all" ? ` with status "${filter}"` : ""}.</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((l) => (
            <li key={l.id}>
              <Card>
                <CardContent className="space-y-2 pt-6">
                  {editingId === l.id ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} maxLength={120} />
                      <Input value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} maxLength={32} />
                      <Input value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} maxLength={200} />
                      <textarea value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} maxLength={2000} rows={2}
                        className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm sm:col-span-2" />
                      <div className="flex gap-2 sm:col-span-2">
                        <Button size="sm" disabled={pending}
                          onClick={() => run(() => updateLead({ id: l.id, ...edit, status: l.status }), () => { setEditingId(null); refresh(); })}>
                          Save
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>Cancel</Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium">{l.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {[l.phone, l.email].filter(Boolean).join(" · ") || "—"}
                          </p>
                          {l.notes && <p className="text-sm text-muted-foreground whitespace-pre-wrap">{l.notes}</p>}
                        </div>
                        <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-xs">{l.status}</span>
                      </div>
                      {canWrite && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <select
                            className="rounded-md border border-input bg-transparent px-2 py-1 text-xs"
                            value={l.status}
                            disabled={pending}
                            onChange={(e) => run(() => setLeadStatus({ id: l.id, status: e.target.value }), refresh)}
                          >
                            {LEAD_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                          </select>
                          <Button size="sm" variant="outline" disabled={pending}
                            onClick={() => { setEditingId(l.id); setEdit({ name: l.name, phone: l.phone ?? "", email: l.email ?? "", notes: l.notes ?? "" }); }}>
                            Edit
                          </Button>
                          <Button size="sm" variant="destructive" disabled={pending}
                            onClick={() => run(() => deleteLead(l.id), refresh)}>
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
      )}
    </div>
  );
}
