"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  createProduct,
  updateProduct,
  toggleProduct,
  deleteProduct,
} from "@/lib/products/actions";

export type ProductRow = {
  id: string;
  name: string;
  description: string | null;
  price: number | null;
  currency: string;
  is_active: boolean;
};

export function ProductManager({
  products: initial,
  canWrite,
}: {
  products: ProductRow[];
  canWrite: boolean;
}) {
  const products = initial;
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState({ name: "", description: "", price: "", currency: "USD" });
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

  const priceNum = (s: string) => (s.trim() === "" ? null : Number(s));

  return (
    <div className="space-y-4">
      {canWrite && (
        <Card>
          <CardContent className="grid gap-3 pt-6 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="p-name">Name</Label>
              <Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="p-price">Price</Label>
              <Input id="p-price" type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="p-cur">Currency</Label>
              <Input id="p-cur" value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} className="w-24" />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="p-desc">Description</Label>
              <textarea
                id="p-desc"
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                maxLength={1000}
                rows={2}
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
              />
            </div>
            <div className="sm:col-span-2">
              <Button
                disabled={pending || !name.trim()}
                onClick={() =>
                  run(
                    () => createProduct({ name, description: desc || undefined, price: priceNum(price), currency }),
                    () => { setName(""); setDesc(""); setPrice(""); setCurrency("USD"); refresh(); }
                  )
                }
              >
                Add product
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}

      {products.length === 0 ? (
        <p className="text-sm text-muted-foreground">No products yet.</p>
      ) : (
        <ul className="space-y-3">
          {products.map((p) => (
            <li key={p.id}>
              <Card className={p.is_active ? "" : "opacity-60"}>
                <CardContent className="space-y-2 pt-6">
                  {editingId === p.id ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} maxLength={120} />
                      <Input type="number" min="0" step="0.01" value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} />
                      <Input value={edit.currency} onChange={(e) => setEdit({ ...edit, currency: e.target.value.toUpperCase() })} maxLength={3} className="w-24" />
                      <textarea
                        value={edit.description}
                        onChange={(e) => setEdit({ ...edit, description: e.target.value })}
                        maxLength={1000}
                        rows={2}
                        className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none sm:col-span-2"
                      />
                      <div className="flex gap-2 sm:col-span-2">
                        <Button size="sm" disabled={pending}
                          onClick={() => run(() => updateProduct({
                            id: p.id, name: edit.name, description: edit.description || undefined,
                            price: priceNum(edit.price), currency: edit.currency, isActive: p.is_active,
                          }), () => { setEditingId(null); refresh(); })}>
                          Save
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>Cancel</Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-medium">{p.name}</p>
                          {p.description && <p className="text-sm text-muted-foreground whitespace-pre-wrap">{p.description}</p>}
                          <p className="text-sm">
                            {p.price != null ? `${p.currency} ${p.price}` : "No price"}
                          </p>
                        </div>
                        {!p.is_active && <span className="text-xs text-muted-foreground">inactive</span>}
                      </div>
                      {canWrite && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button size="sm" variant="outline" disabled={pending}
                            onClick={() => { setEditingId(p.id); setEdit({ name: p.name, description: p.description ?? "", price: p.price?.toString() ?? "", currency: p.currency }); }}>
                            Edit
                          </Button>
                          <Button size="sm" variant="outline" disabled={pending}
                            onClick={() => run(() => toggleProduct(p.id), refresh)}>
                            {p.is_active ? "Disable" : "Enable"}
                          </Button>
                          <Button size="sm" variant="destructive" disabled={pending}
                            onClick={() => run(() => deleteProduct(p.id), refresh)}>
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
