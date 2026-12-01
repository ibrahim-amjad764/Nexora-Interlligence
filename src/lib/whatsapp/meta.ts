/**
 * Meta Graph API verification for WhatsApp connections.
 *
 * Proves: the submitted access token can access the specified WABA, and the
 * submitted phone_number_id belongs to that WABA (via the WABA's
 * phone_numbers edge). It does NOT prove legal business ownership — a WABA
 * member's token legitimately sees all numbers in that WABA.
 *
 * Security rules baked in:
 *  - Token travels ONLY in the Authorization header — never in URLs, logs,
 *    or error strings.
 *  - pagination.next URLs are NEVER followed; requests are rebuilt from the
 *    fixed Graph endpoint + a validated `after` cursor.
 *  - Fails closed: malformed responses, bad cursors, repeated cursors and
 *    page-cap exhaustion all return "inconclusive" — never "not_in_waba".
 *  - No imports: this module is dependency-free so it can be unit-tested
 *    with a mocked fetch in plain Node.
 */

export type WhatsAppVerifyInput = {
  wabaId: string;
  phoneNumberId: string;
  accessToken: string;
};

export type WhatsAppVerifyOk = {
  ok: true;
  /** Canonical display number returned by Meta — authoritative for storage. */
  displayPhoneNumber: string;
  verifiedName: string | null;
};

export type WhatsAppVerifyFailure =
  | "invalid_token"
  | "no_access"
  | "not_found"
  | "rate_limited"
  | "not_in_waba"
  | "missing_display_number"
  | "inconclusive";

export type WhatsAppVerifyResult = WhatsAppVerifyOk | { ok: false; reason: WhatsAppVerifyFailure };

export const VERIFY_FAILURE_MESSAGES: Record<WhatsAppVerifyFailure, string> = {
  invalid_token: "The access token is invalid or expired. Generate a new token in the Meta App Dashboard.",
  no_access: "This token does not have access to the specified WhatsApp Business Account.",
  not_found: "The WhatsApp Business Account or phone number was not found for this token.",
  rate_limited: "Meta is rate limiting requests. Please try again in a moment.",
  not_in_waba: "This phone number does not belong to the specified WhatsApp Business Account.",
  missing_display_number: "Meta did not return a valid display phone number for this connection.",
  inconclusive: "Could not complete verification with Meta. Please try again.",
};

const GRAPH_HOST = "graph.facebook.com";
const MAX_PAGES = 10;
const MAX_CURSOR_LEN = 512;
const CURSOR_RE = /^[A-Za-z0-9_\-./=+]+$/;
const TIMEOUT_MS = 10_000;

export type VerifyOptions = {
  apiVersion?: string;
  fetchImpl?: typeof fetch;
};

export async function verifyWhatsAppCredentials(
  input: WhatsAppVerifyInput,
  opts: VerifyOptions = {}
): Promise<WhatsAppVerifyResult> {
  const version =
    opts.apiVersion ?? process.env.META_GRAPH_API_VERSION ?? "v26.0";
  const doFetch = opts.fetchImpl ?? fetch;
  const seenCursors = new Set<string>();
  let after: string | null = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(
      `https://${GRAPH_HOST}/${version}/${input.wabaId}/phone_numbers`
    );
    url.searchParams.set("fields", "id,display_phone_number,verified_name");
    if (after) url.searchParams.set("after", after);

    let res: Response;
    try {
      res = await doFetch(url.toString(), {
        headers: { Authorization: `Bearer ${input.accessToken}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      // Network failure / timeout / DNS — inconclusive, never a hard reject.
      return { ok: false, reason: "inconclusive" };
    }

    if (res.status === 429) return { ok: false, reason: "rate_limited" };
    if (res.status === 401) return { ok: false, reason: "invalid_token" };
    if (res.status === 403) return { ok: false, reason: "no_access" };
    if (res.status === 404) return { ok: false, reason: "not_found" };
    if (res.status >= 500) return { ok: false, reason: "inconclusive" };

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return { ok: false, reason: "inconclusive" };
    }

    // Meta embeds an error object even on some 200s / 4xx bodies.
    const metaError = (json as { error?: { code?: number } } | null)?.error;
    if (metaError) {
      const code = metaError.code;
      if (code === 190) return { ok: false, reason: "invalid_token" };
      if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80008)
        return { ok: false, reason: "rate_limited" };
      if (code === 10 || code === 200 || code === 294)
        return { ok: false, reason: "no_access" };
      return { ok: false, reason: "inconclusive" };
    }
    if (!res.ok) return { ok: false, reason: "inconclusive" };

    const data = (json as { data?: unknown } | null)?.data;
    if (!Array.isArray(data)) return { ok: false, reason: "inconclusive" };

    for (const entry of data) {
      const e = entry as {
        id?: unknown;
        display_phone_number?: unknown;
        verified_name?: unknown;
      } | null;
      if (e?.id === input.phoneNumberId) {
        const dpn = e.display_phone_number;
        if (typeof dpn !== "string" || dpn.trim().length === 0) {
          return { ok: false, reason: "missing_display_number" };
        }
        return {
          ok: true,
          displayPhoneNumber: dpn,
          verifiedName:
            typeof e.verified_name === "string" ? e.verified_name : null,
        };
      }
    }

    // Not on this page — inspect pagination safely.
    const paging = (json as { paging?: { next?: unknown; cursors?: { after?: unknown } } } | null)?.paging;
    const hasNext = paging?.next != null;
    if (!hasNext) return { ok: false, reason: "not_in_waba" };

    const cursor = paging?.cursors?.after;
    if (
      typeof cursor !== "string" ||
      cursor.length === 0 ||
      cursor.length > MAX_CURSOR_LEN ||
      !CURSOR_RE.test(cursor) ||
      seenCursors.has(cursor)
    ) {
      return { ok: false, reason: "inconclusive" };
    }
    seenCursors.add(cursor);
    after = cursor;
  }

  // Page cap reached while more pages remained — inconclusive, NOT "not found".
  return { ok: false, reason: "inconclusive" };
}
