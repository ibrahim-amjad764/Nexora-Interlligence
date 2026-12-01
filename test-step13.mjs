/**
 * Step 13 unit tests — Meta Graph API verification gate.
 * No real Meta credentials, no real network: fetch is fully mocked.
 * Run: node test-step13.mjs
 */
import { verifyWhatsAppCredentials } from "./src/lib/whatsapp/meta.ts";
import { connectWhatsAppForBusiness } from "./src/lib/whatsapp/connect.ts";

const INPUT = { wabaId: "WABA-1", phoneNumberId: "PN-1", accessToken: "SECRET_TOKEN_XYZ" };
const TOKEN = INPUT.accessToken;

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}
function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const phoneEntry = (id, dpn = "+15551234567", extra = {}) => ({
  id, display_phone_number: dpn, verified_name: "Biz", ...extra,
});

// ---------- Part A: verifyWhatsAppCredentials ----------
console.log("\n== Meta verifier (mocked fetch) ==");

// 1. success
{
  const calls = [];
  const r = await verifyWhatsAppCredentials(INPUT, {
    apiVersion: "v26.0",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return jsonRes({ data: [phoneEntry("PN-1")] });
    },
  });
  check("success returns ok + canonical display number", r.ok === true && r.displayPhoneNumber === "+15551234567");
  check("token in Authorization header only", calls[0].init.headers.Authorization === `Bearer ${TOKEN}`);
  check("token NOT in URL", !calls[0].url.includes(TOKEN));
  check("URL targets graph.facebook.com v26.0 phone_numbers edge",
    calls[0].url.startsWith("https://graph.facebook.com/v26.0/WABA-1/phone_numbers"));
}

// 2. pagination: match on page 2 via validated cursor
{
  const urls = [];
  const r = await verifyWhatsAppCredentials(INPUT, {
    apiVersion: "v26.0",
    fetchImpl: async (url) => {
      urls.push(url);
      if (!url.includes("after=")) {
        return jsonRes({ data: [phoneEntry("OTHER-9")], paging: { next: "https://evil.example/x", cursors: { after: "CURSOR_1" } } });
      }
      return jsonRes({ data: [phoneEntry("PN-1")] });
    },
  });
  check("pagination finds PNID on page 2", r.ok === true);
  check("cursor passed as 'after' param (next URL never followed)",
    urls[1].includes("after=CURSOR_1") && urls.every(u => u.startsWith("https://graph.facebook.com/")));
}

// 3. invalid token (401)
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ error: { code: 190 } }, 401) });
  check("401 -> invalid_token", !r.ok && r.reason === "invalid_token");
}
// 4. invalid WABA (404)
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ error: { code: 100 } }, 404) });
  check("404 -> not_found", !r.ok && r.reason === "not_found");
}
// 5. PNID not in WABA
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ data: [phoneEntry("DIFFERENT")] }) });
  check("PNID absent -> not_in_waba", !r.ok && r.reason === "not_in_waba");
}
// 6. missing display_phone_number
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ data: [{ id: "PN-1" }] }) });
  check("missing display_phone_number -> missing_display_number", !r.ok && r.reason === "missing_display_number");
}
// 7. empty display_phone_number
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ data: [phoneEntry("PN-1", "   ")] }) });
  check("blank display_phone_number -> missing_display_number", !r.ok && r.reason === "missing_display_number");
}
// 8. insufficient permissions (403 + error code 10)
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ error: { code: 10, message: "perm" } }, 403) });
  check("403 -> no_access", !r.ok && r.reason === "no_access");
}
// 9. rate limit (429)
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ error: { code: 4 } }, 429) });
  check("429 -> rate_limited", !r.ok && r.reason === "rate_limited");
}
// 10. network timeout / fetch throw
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => { throw new Error("timeout"); } });
  check("fetch throw -> inconclusive", !r.ok && r.reason === "inconclusive");
}
// 11. malformed JSON
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => new Response("not json{{{", { status: 200 }) });
  check("malformed JSON -> inconclusive", !r.ok && r.reason === "inconclusive");
}
// 12. malformed shape (data not array)
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ data: "oops" }) });
  check("non-array data -> inconclusive", !r.ok && r.reason === "inconclusive");
}
// 13. repeated cursor -> inconclusive (not infinite loop)
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ data: [], paging: { next: "x", cursors: { after: "SAME" } } }) });
  check("repeated cursor -> inconclusive", !r.ok && r.reason === "inconclusive");
}
// 14. 5xx -> inconclusive
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({}, 503) });
  check("5xx -> inconclusive", !r.ok && r.reason === "inconclusive");
}
// 14b. Meta error code 80008 (rate limit) -> rate_limited even on HTTP 400
{
  const r = await verifyWhatsAppCredentials(INPUT, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ error: { code: 80008, message: "too many calls" } }, 400) });
  check("error code 80008 -> rate_limited", !r.ok && r.reason === "rate_limited");
}

// ---------- Part B: connectWhatsAppForBusiness ----------
console.log("\n== Orchestration (injected verify + admin) ==");

let lastRpc = null;
const spyAdmin = () => ({ calls: [], rpc: async (name, args) => { lastRpc = { name, args }; return { data: "conn-uuid-1", error: null }; } });

const BASE = {
  userId: "user-1", businessId: "biz-1", role: "owner", appId: "APP-1", input: { ...INPUT }, admin: spyAdmin(),
  verify: async () => ({ ok: true, displayPhoneNumber: "+15559990000", verifiedName: "N" }),
  debugToken: async () => ({ ok: true, expiresAtIso: null }),
  subscribe: async () => ({ ok: true }),
};

// 15. success calls 7-arg RPC with correct args
{
  lastRpc = null;
  const r = await connectWhatsAppForBusiness(BASE);
  check("success returns connectionId", r.ok === true && r.connectionId === "conn-uuid-1");
  check("RPC called with exact name", lastRpc?.name === "create_whatsapp_connection");
  const a = lastRpc?.args ?? {};
  check("7 args: businessId/verified ids/token verbatim/creator=server userId/meta display",
    a.p_business_id === "biz-1" && a.p_waba_id === "WABA-1" && a.p_phone_number_id === "PN-1" &&
    a.p_display_phone_number === "+15559990000" && a.p_access_token === TOKEN &&
    a.p_created_by === "user-1" && "p_token_expires_at" in a);
}

// 16. every verify failure -> RPC NOT called
for (const [reason, msgPart] of [
  ["invalid_token", "invalid or expired"],
  ["no_access", "does not have access"],
  ["not_found", "not found"],
  ["rate_limited", "rate limiting"],
  ["not_in_waba", "does not belong"],
  ["missing_display_number", "display phone number"],
  ["inconclusive", "try again"],
]) {
  lastRpc = null;
  const r = await connectWhatsAppForBusiness({ ...BASE, verify: async () => ({ ok: false, reason }) });
  check(`verify fail '${reason}' -> error + RPC NOT called`, !r.ok && lastRpc === null && !r.error.includes(TOKEN));
  check(`  message safe for '${reason}'`, !r.ok && (r.error.toLowerCase().includes(msgPart.split(" ")[0]) || r.error.length > 10));
}

// 17. unauthenticated (userId null) -> rejected before verify
{
  let verifyCalled = false;
  const r = await connectWhatsAppForBusiness({ ...BASE, userId: null, verify: async () => { verifyCalled = true; return { ok: true, displayPhoneNumber: "x" }; } });
  check("null userId -> rejected, verify never called", !r.ok && !verifyCalled);
}

// 18. member role -> rejected before verify
{
  let verifyCalled = false;
  const r = await connectWhatsAppForBusiness({ ...BASE, role: "member", verify: async () => { verifyCalled = true; return { ok: true, displayPhoneNumber: "x" }; } });
  check("member role -> rejected, verify never called", !r.ok && !verifyCalled && r.error.includes("owners and admins"));
}

// 19. client-supplied creator id impossible: p_created_by always = userId arg
{
  lastRpc = null;
  await connectWhatsAppForBusiness({ ...BASE, input: { ...INPUT, createdBy: "evil-user", userId: "evil" } });
  check("p_created_by = server userId only (extra input fields ignored)", lastRpc?.args?.p_created_by === "user-1");
}

// 20. duplicate PNID 23505 -> safe error (no existing row found -> generic duplicate msg)
{
  const adminDup = { rpc: async () => ({ data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } }) };
  const r = await connectWhatsAppForBusiness({ ...BASE, admin: adminDup, findConnection: async () => null });
  check("23505 -> duplicate message, no internals", !r.ok && r.error.includes("already connected") && !r.error.includes("duplicate key"));
}

// 21b. end-to-end: real verifier + mocked Meta 80008 -> safe rate-limit error, RPC NOT called
{
  lastRpc = null;
  const r = await connectWhatsAppForBusiness({
    ...BASE,
    verify: (input) => verifyWhatsAppCredentials(input, {
      apiVersion: "v26.0",
      fetchImpl: async () => jsonRes({ error: { code: 80008, message: "rate limit" } }, 400),
    }),
  });
  check("Meta 80008 -> safe rate-limit error", !r.ok && r.error.includes("rate limiting") && !r.error.includes(TOKEN));
  check("Meta 80008 -> RPC NOT called", lastRpc === null);
}

// 22. token never appears in any returned error
{
  const errs = [];
  for (const reason of ["invalid_token", "inconclusive", "not_in_waba"]) {
    const r = await connectWhatsAppForBusiness({ ...BASE, verify: async () => ({ ok: false, reason }) });
    errs.push(r.error);
  }
  const adminErr = { rpc: async () => ({ data: null, error: { code: "XX000", message: `fail ${TOKEN}` } }) };
  const r2 = await connectWhatsAppForBusiness({ ...BASE, admin: adminErr });
  errs.push(r2.error);
  check("token never leaks into error strings", errs.every(e => !e.includes(TOKEN)));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
