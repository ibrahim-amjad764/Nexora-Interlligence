"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown } from "lucide-react";
import { setActiveBusiness } from "@/lib/business/actions";
import type { BusinessMembership } from "@/lib/business/context";
import { cn } from "cn";

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
};

export function BusinessSwitcher({
  memberships,
  activeBusiness,
}: {
  memberships: BusinessMembership[];
  activeBusiness: BusinessMembership | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  function select(businessId: string) {
    setOpen(false);
    if (businessId === activeBusiness?.businessId) return;
    startTransition(async () => {
      await setActiveBusiness(businessId);
      router.refresh();
    });
  }

  if (!activeBusiness) return null;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={isPending}
        className="flex items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-60"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="max-w-40 truncate">{activeBusiness.name}</span>
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute right-0 top-full z-50 mt-1 w-64 rounded-lg border bg-popover p-1 shadow-md"
        >
          {memberships.map((m) => {
            const isActive = m.businessId === activeBusiness.businessId;
            return (
              <button
                key={m.businessId}
                type="button"
                role="option"
                aria-selected={isActive}
                onClick={() => select(m.businessId)}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted"
              >
                <Check
                  className={cn("size-4 shrink-0", isActive ? "opacity-100" : "opacity-0")}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{m.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {ROLE_LABELS[m.role] ?? m.role}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
