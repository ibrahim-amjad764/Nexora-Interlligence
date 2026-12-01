/**
 * Validates a user-supplied redirect target (e.g. `?next=`).
 *
 * Only same-origin absolute paths are allowed. The value is parsed with the
 * WHATWG URL parser against a placeholder origin; anything that does not
 * resolve to a plain `/path` on that origin — external URLs, protocol-relative
 * URLs (`//evil.com`), backslash tricks (`/\evil.com`, which URL parsers treat
 * as `/`), `javascript:` URLs, or control characters — falls back to
 * `fallback`. This prevents open-redirect vulnerabilities through
 * login/callback flows.
 */
export function getSafeRedirectPath(
  value: string | null | undefined,
  fallback = "/dashboard"
): string {
  if (!value) return fallback;

  const trimmed = value.trim();

  // Must look like a same-origin path, never a scheme or protocol-relative URL.
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return fallback;

  // Reject backslashes (URL parsers normalize `\` to `/`, enabling
  // `//evil.com`-style escapes) and control characters.
  if (/[\\\u0000-\u001f\u007f]/.test(trimmed)) return fallback;

  try {
    const url = new URL(trimmed, "https://redirect-check.invalid");
    const safe = url.pathname + url.search + url.hash;

    // The parsed result must still be a plain same-origin path.
    if (!safe.startsWith("/") || safe.startsWith("//")) return fallback;
    return safe;
  } catch {
    return fallback;
  }
}
