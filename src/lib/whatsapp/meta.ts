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

// ---------------------------------------------------------------------------
// Token debug — proves the token belongs to OUR Meta app and has the required
// WhatsApp Business permissions. Also yields the authoritative expiry.
// ---------------------------------------------------------------------------

export type DebugTokenOk = {
  ok: true;
  appId: string;
  /** ISO expiry from Meta, or null when expires_at === 0 (never expires). */
  expiresAtIso: string | null;
};

export type DebugTokenFailure =
  | "invalid_token"
  | "wrong_app"
  | "missing_permission"
  | "inconclusive";

export type DebugTokenResult = DebugTokenOk | { ok: false; reason: DebugTokenFailure };

export const DEBUG_TOKEN_MESSAGES: Record<DebugTokenFailure, string> = {
  invalid_token: "The access token is invalid or expired. Generate a new token in the Meta App Dashboard.",
  wrong_app: "This access token was not issued for the Nexora Meta app. Use a token generated through Nexora's WhatsApp connection flow.",
  missing_permission: "This token is missing the required WhatsApp Business management permission.",
  inconclusive: "Could not validate the access token with Meta. Please try again.",
};

const REQUIRED_SCOPE = "whatsapp_business_management";

/**
 * GET /{version}/debug_token?input_token=... authenticated with the APP access
 * token ({appId}|{appSecret}). Meta documents expires_at === 0 as "never
 * expires" — mapped to null rather than invented.
 */
export async function debugWhatsAppToken(
  input: { accessToken: string; appId: string; appSecret: string },
  opts: VerifyOptions = {}
): Promise<DebugTokenResult> {
  const version =
    opts.apiVersion ?? process.env.META_GRAPH_API_VERSION ?? "v26.0";
  const doFetch = opts.fetchImpl ?? fetch;

  const url = new URL(`https://${GRAPH_HOST}/${version}/debug_token`);
  url.searchParams.set("input_token", input.accessToken);

  let res: Response;
  try {
    res = await doFetch(url.toString(), {
      headers: { Authorization: `Bearer ${input.appId}|${input.appSecret}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: "inconclusive" };
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { ok: false, reason: "inconclusive" };
  }

  const metaError = (json as { error?: { code?: number } } | null)?.error;
  if (metaError || !res.ok) {
    if (metaError?.code === 190) return { ok: false, reason: "invalid_token" };
    return { ok: false, reason: "inconclusive" };
  }

  const data = (json as { data?: unknown } | null)?.data;
  if (!data || typeof data !== "object") {
    return { ok: false, reason: "inconclusive" };
  }
  const d = data as {
    is_valid?: unknown;
    app_id?: unknown;
    expires_at?: unknown;
    scopes?: unknown;
    granular_scopes?: unknown;
  };

  if (d.is_valid !== true) return { ok: false, reason: "invalid_token" };
  if (String(d.app_id ?? "") !== input.appId) {
    return { ok: false, reason: "wrong_app" };
  }

  const scopes = Array.isArray(d.scopes) ? (d.scopes as unknown[]) : [];
  const granular = Array.isArray(d.granular_scopes)
    ? (d.granular_scopes as { scope?: unknown }[])
    : [];
  const hasScope =
    scopes.includes(REQUIRED_SCOPE) ||
    granular.some((s) => s?.scope === REQUIRED_SCOPE);
  if (!hasScope) return { ok: false, reason: "missing_permission" };

  if (typeof d.expires_at !== "number" || !Number.isFinite(d.expires_at)) {
    return { ok: false, reason: "inconclusive" };
  }
  const expiresAtIso =
    d.expires_at === 0 ? null : new Date(d.expires_at * 1000).toISOString();

  return { ok: true, appId: input.appId, expiresAtIso };
}

// ---------------------------------------------------------------------------
// WABA subscription — POST /{version}/{waba}/subscribed_apps
// ---------------------------------------------------------------------------

export type SubscribeFailure =
  | "invalid_token"
  | "no_access"
  | "not_found"
  | "rate_limited"
  | "inconclusive";

export type SubscribeResult =
  | { ok: true }
  | { ok: false; reason: SubscribeFailure; ambiguous: boolean };

export const SUBSCRIBE_FAILURE_MESSAGES: Record<SubscribeFailure, string> = {
  invalid_token: "The access token is invalid or expired. Generate a new token in the Meta App Dashboard.",
  no_access: "This token does not have permission to subscribe the WhatsApp Business Account to webhooks.",
  not_found: "The WhatsApp Business Account was not found for this token.",
  rate_limited: "Meta is rate limiting requests. Please try again in a moment.",
  inconclusive: "Could not confirm the WhatsApp subscription with Meta.",
};

export type SubscribeOptions = VerifyOptions & {
  /** Total attempts including the first. Default 3. */
  maxAttempts?: number;
  /** Base backoff delay in ms (multiplied by attempt number). Default 500. */
  retryDelayMs?: number;
};

// ---------------------------------------------------------------------------
// Subscription reconciliation — GET /{waba}/subscribed_apps
// Used to resolve AMBIGUOUS POST outcomes (timeout/5xx/malformed) instead of
// blindly retrying an operation whose idempotency is not documented.
// ---------------------------------------------------------------------------

export type ReconcileResult =
  | { ok: true; subscribed: boolean } // true = exact app-id match found
  | { ok: false };                    // inconclusive — caller must preserve state

/**
 * Lists apps subscribed to the WABA and checks for an EXACT string match of
 * node.id against appId (never name/substring). Paginates with the same
 * fail-closed cursor rules as the Step-13 phone-number verifier.
 */
export async function reconcileWhatsAppWabaSubscription(
  input: { wabaId: string; accessToken: string; appId: string },
  opts: VerifyOptions = {}
): Promise<ReconcileResult> {
  const version =
    opts.apiVersion ?? process.env.META_GRAPH_API_VERSION ?? "v26.0";
  const doFetch = opts.fetchImpl ?? fetch;
  const seenCursors = new Set<string>();
  let after: string | null = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(
      `https://${GRAPH_HOST}/${version}/${input.wabaId}/subscribed_apps`
    );
    url.searchParams.set("fields", "id");
    if (after) url.searchParams.set("after", after);

    let res: Response;
    try {
      res = await doFetch(url.toString(), {
        headers: { Authorization: `Bearer ${input.accessToken}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return { ok: false };
    }

    if (!res.ok) return { ok: false };

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return { ok: false };
    }

    const metaError = (json as { error?: unknown } | null)?.error;
    if (metaError) return { ok: false };

    const data = (json as { data?: unknown } | null)?.data;
    if (!Array.isArray(data)) return { ok: false };

    for (const entry of data) {
      const e = entry as { id?: unknown } | null;
      if (e?.id != null && String(e.id) === input.appId) {
        return { ok: true, subscribed: true };
      }
    }

    const paging = (json as { paging?: { next?: unknown; cursors?: { after?: unknown } } } | null)?.paging;
    const hasNext = paging?.next != null;
    if (!hasNext) return { ok: true, subscribed: false };

    const cursor = paging?.cursors?.after;
    if (
      typeof cursor !== "string" ||
      cursor.length === 0 ||
      cursor.length > MAX_CURSOR_LEN ||
      !CURSOR_RE.test(cursor) ||
      seenCursors.has(cursor)
    ) {
      return { ok: false };
    }
    seenCursors.add(cursor);
    after = cursor;
  }

  return { ok: false }; // page cap reached — inconclusive
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Subscribes OUR Meta app to the WABA's webhooks. Meta documents success as
 * { "success": true } — an HTTP 200 alone is NOT accepted.
 *
 * Retry policy: ONLY confirmed rate-limit responses (HTTP 429 or Meta error
 * codes 4/17/32/613/80008) are retried — at most 2 retries after the initial
 * attempt, with linear backoff. Ambiguous outcomes (timeout, connection
 * reset, 5xx, malformed body) are NEVER blindly retried; instead the
 * subscription is reconciled via GET subscribed_apps:
 *   - exact app-id match        -> ok
 *   - clean traversal, no match -> inconclusive/ambiguous (NOT success)
 *   - reconcile failure         -> inconclusive/ambiguous
 *
 * ambiguous=true means Meta may have applied the subscription; callers must
 * preserve the pending connection. ambiguous=false means definitive
 * rejection (4xx / business errors) and pending-only cleanup is safe.
 */
export async function subscribeWhatsAppWaba(
  input: { wabaId: string; accessToken: string; appId: string },
  opts: SubscribeOptions = {}
): Promise<SubscribeResult> {
  const version =
    opts.apiVersion ?? process.env.META_GRAPH_API_VERSION ?? "v26.0";
  const doFetch = opts.fetchImpl ?? fetch;
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 3); // initial + 2 retries
  const retryDelayMs = opts.retryDelayMs ?? 500;

  const inconclusive: SubscribeResult = {
    ok: false,
    reason: "inconclusive",
    ambiguous: true,
  };

  const reconcile = async (): Promise<SubscribeResult> => {
    const r = await reconcileWhatsAppWabaSubscription(
      { wabaId: input.wabaId, accessToken: input.accessToken, appId: input.appId },
      { apiVersion: version, fetchImpl: doFetch }
    );
    if (r.ok && r.subscribed) return { ok: true };
    return inconclusive; // no match OR reconcile failed — never claim success
  };

  let last: SubscribeResult = inconclusive;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) await sleep(retryDelayMs * attempt);

    const url = new URL(
      `https://${GRAPH_HOST}/${version}/${input.wabaId}/subscribed_apps`
    );

    let res: Response;
    try {
      res = await doFetch(url.toString(), {
        method: "POST",
        headers: { Authorization: `Bearer ${input.accessToken}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return reconcile(); // timeout/reset — ambiguous, reconcile instead of retry
    }

    // Only confirmed rate-limiting is retried.
    if (res.status === 429) {
      last = { ok: false, reason: "rate_limited", ambiguous: false };
      continue;
    }
    if (res.status === 401) {
      return { ok: false, reason: "invalid_token", ambiguous: false };
    }
    if (res.status === 403) {
      return { ok: false, reason: "no_access", ambiguous: false };
    }
    if (res.status === 404) {
      return { ok: false, reason: "not_found", ambiguous: false };
    }
    if (res.status >= 500) {
      return reconcile(); // server error — outcome unknown
    }
    if (res.status >= 400) {
      // Other 4xx — request rejected before processing: definitive.
      return { ok: false, reason: "inconclusive", ambiguous: false };
    }

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return reconcile(); // malformed body — outcome unknown
    }

    const metaError = (json as { error?: { code?: number } } | null)?.error;
    if (metaError) {
      const code = metaError.code;
      if (code === 190) return { ok: false, reason: "invalid_token", ambiguous: false };
      if (code === 10 || code === 200 || code === 294)
        return { ok: false, reason: "no_access", ambiguous: false };
      if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80008) {
        last = { ok: false, reason: "rate_limited", ambiguous: false };
        continue;
      }
      return reconcile(); // unrecognized Meta error — outcome unknown
    }

    const success = (json as { success?: unknown } | null)?.success;
    if (success === true || success === "true") {
      return { ok: true };
    }
    // 200 without the documented success marker — outcome unknown.
    return reconcile();
  }

  return last; // rate-limit retries exhausted — definitively not subscribed
}
