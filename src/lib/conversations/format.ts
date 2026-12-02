/** Pure display helpers for the inbox UI (P5.3). Plain-Node testable. */

export function formatRelativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const diff = Math.max(0, now - t);
  const m = Math.floor(diff / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(t).toLocaleDateString();
}

export function conversationLabel(
  profileName: string | null | undefined,
  waId: string | null | undefined
): string {
  const name = profileName?.trim();
  if (name) return name;
  return waId?.trim() || "Unknown contact";
}
