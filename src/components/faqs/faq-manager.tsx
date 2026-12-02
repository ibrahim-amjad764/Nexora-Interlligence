"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  createFaq,
  updateFaq,
  toggleFaq,
  moveFaq,
  deleteFaq,
} from "@/lib/faqs/actions";

export type FaqRow = {
  id: string;
  question: string;
  answer: string;
  sort_order: number;
  is_active: boolean;
};

export function FaqManager({
  faqs: initial,
  canWrite,
}: {
  faqs: FaqRow[];
  canWrite: boolean;
}) {
  const faqs = initial;
  const [q, setQ] = useState("");
  const [a, setA] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editQ, setEditQ] = useState("");
  const [editA, setEditA] = useState("");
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

  function refresh() {
    // Server actions mutate DB; simplest reliable refresh is router reload —
    // but we keep local state in sync optimistically where trivial.
    window.location.reload();
  }

  return (
    <div className="space-y-4">
      {canWrite && (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <div className="space-y-1">
              <Label htmlFor="faq-q">Question</Label>
              <Input
                id="faq-q"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                maxLength={300}
                placeholder="e.g. What are your opening hours?"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="faq-a">Answer</Label>
              <textarea
                id="faq-a"
                value={a}
                onChange={(e) => setA(e.target.value)}
                maxLength={2000}
                rows={3}
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                placeholder="The assistant's answer…"
              />
            </div>
            <Button
              disabled={pending || !q.trim() || !a.trim()}
              onClick={() =>
                run(() => createFaq({ question: q, answer: a }), () => {
                  setQ("");
                  setA("");
                  refresh();
                })
              }
            >
              Add FAQ
            </Button>
          </CardContent>
        </Card>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}

      {faqs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No FAQs yet.</p>
      ) : (
        <ul className="space-y-3">
          {faqs.map((f, i) => (
            <li key={f.id}>
              <Card className={f.is_active ? "" : "opacity-60"}>
                <CardContent className="space-y-2 pt-6">
                  {editingId === f.id ? (
                    <>
                      <Input value={editQ} onChange={(e) => setEditQ(e.target.value)} maxLength={300} />
                      <textarea
                        value={editA}
                        onChange={(e) => setEditA(e.target.value)}
                        maxLength={2000}
                        rows={3}
                        className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          disabled={pending}
                          onClick={() =>
                            run(
                              () => updateFaq({ id: f.id, question: editQ, answer: editA, isActive: f.is_active }),
                              () => { setEditingId(null); refresh(); }
                            )
                          }
                        >
                          Save
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                          Cancel
                        </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="font-medium">{f.question}</p>
                      <p className="text-sm text-muted-foreground whitespace-pre-wrap">{f.answer}</p>
                      <div className="flex flex-wrap gap-2 pt-1">
                        {canWrite && (
                          <>
                            <Button size="sm" variant="outline" disabled={pending || i === 0}
                              onClick={() => run(() => moveFaq({ id: f.id, direction: "up" }), refresh)}>
                              ↑
                            </Button>
                            <Button size="sm" variant="outline" disabled={pending || i === faqs.length - 1}
                              onClick={() => run(() => moveFaq({ id: f.id, direction: "down" }), refresh)}>
                              ↓
                            </Button>
                            <Button size="sm" variant="outline" disabled={pending}
                              onClick={() => run(() => toggleFaq(f.id), refresh)}>
                              {f.is_active ? "Disable" : "Enable"}
                            </Button>
                            <Button size="sm" variant="outline" disabled={pending}
                              onClick={() => { setEditingId(f.id); setEditQ(f.question); setEditA(f.answer); }}>
                              Edit
                            </Button>
                            <Button size="sm" variant="destructive" disabled={pending}
                              onClick={() => run(() => deleteFaq(f.id), refresh)}>
                              Delete
                            </Button>
                          </>
                        )}
                        {!f.is_active && <span className="text-xs text-muted-foreground self-center">inactive</span>}
                      </div>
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
