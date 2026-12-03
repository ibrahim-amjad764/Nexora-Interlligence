/**
 * Structured JSON logging (Phase 8 M5 / F-28).
 * Single-line JSON to stdout/stderr — Docker json-file driver captures it.
 * NEVER pass secrets, tokens, wa_ids, message bodies, or webhook payloads
 * in `fields`. Callers must sanitize before calling.
 */

export type LogLevel = "info" | "warn" | "error";
export type LogService = "web" | "worker" | "webhook";

export function logEvent(
  service: LogService,
  level: LogLevel,
  event: string,
  fields: Record<string, string | number | boolean | null> = {}
): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    service,
    event,
    ...fields,
  });
  if (level === "error") console.error(line);
  else console.log(line);
}
