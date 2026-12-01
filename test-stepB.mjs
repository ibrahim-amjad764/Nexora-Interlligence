/**
 * Phase B tests — debug_token, subscribed_apps POST+GET reconciliation,
 * orchestration. Mocked fetch/admin; no live Meta calls. Run: node test-stepB.mjs
 */
import {
  debugWhatsAppToken,
  subscribeWhatsAppWaba,
  reconcileWhatsAppWabaSubscription,
} from "./src/lib/whatsapp/meta.ts";
import { connectWhatsAppForBusiness } from "./src/lib/whatsapp/connect.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}
const jsonRes = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const APP = { appId: "APP-123", appSecret: "APPSECRET" };
const TOK = { accessToken: "USER_TOKEN_X" };
const SUB_INPUT = { wabaId: "WABA-1", accessToken: TOK.accessToken, appId: "APP-123" };

// ---------- debug_token ----------
console.log("\n== debug_token ==");
const goodDebug = {
  data: {
    is_valid: true, app_id: "APP-123", type: "USER", application: "Nexora",
    expires_at: 1893456000, scopes: ["whatsapp_business_management"], granular_scopes: [],
  },
};

{
  let auth = null, url = null;
  const r = await debugWhatsAppToken({ ...TOK, ...APP }, {
    apiVersion: "v26.0",
    fetchImpl: async (u, init) => { url = u; auth = init.headers.Authorization; return jsonRes(goodDebug); },
  });
  check("valid token+app -> ok", r.ok === true);
  check("expires_at -> ISO", r.ok && r.expiresAtIso === new Date(1893456000 * 1000).toISOString());
  check("app access token format id|secret", auth === "Bearer APP-123|APPSECRET");
  check("input_token sent to debug_token endpoint", url.includes("/v26.0/debug_token") && url.includes("input_token="));
}
{
  const r = await debugWhatsAppToken({ ...TOK, ...APP }, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ data: { ...goodDebug.data, is_valid: false } }) });
  check("is_valid=false -> invalid_token", !r.ok && r.reason === "invalid_token");
}
{
  const r = await debugWhatsAppToken({ ...TOK, ...APP }, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ data: { ...goodDebug.data, app_id: "OTHER-APP" } }) });
  check("wrong app_id -> wrong_app", !r.ok && r.reason === "wrong_app");
}
{
  const r = await debugWhatsAppToken({ ...TOK, ...APP }, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ data: { ...goodDebug.data, scopes: ["public_profile"], granular_scopes: [] } }) });
  check("missing scope -> missing_permission", !r.ok && r.reason === "missing_permission");
}
{
  const r = await debugWhatsAppToken({ ...TOK, ...APP }, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ data: { ...goodDebug.data, scopes: [], granular_scopes: [{ scope: "whatsapp_business_management" }] } }) });
  check("scope via granular_scopes -> ok", r.ok === true);
}
{
  const r = await debugWhatsAppToken({ ...TOK, ...APP }, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ data: { ...goodDebug.data, expires_at: 0 } }) });
  check("expires_at=0 (never) -> null expiry", r.ok && r.expiresAtIso === null);
}
{
  const r = await debugWhatsAppToken({ ...TOK, ...APP }, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ data: { is_valid: true, app_id: "APP-123", scopes: ["whatsapp_business_management"] } }) });
  check("missing expires_at -> inconclusive (fail closed)", !r.ok && r.reason === "inconclusive");
}
{
  const r = await debugWhatsAppToken({ ...TOK, ...APP }, { apiVersion: "v26.0", fetchImpl: async () => jsonRes({ error: { code: 190 } }, 400) });
  check("HTTP 400 code 190 -> invalid_token", !r.ok && r.reason === "invalid_token");
}
{
  const r = await debugWhatsAppToken({ ...TOK, ...APP }, { apiVersion: "v26.0", fetchImpl: async () => { throw new Error("net"); } });
  check("network error -> inconclusive", !r.ok && r.reason === "inconclusive");
}

// ---------- reconcileWhatsAppWabaSubscription ----------
console.log("\n== GET subscribed_apps reconciliation ==");
{
  const r = await reconcileWhatsAppWabaSubscription(SUB_INPUT, {
    apiVersion: "v26.0",
    fetchImpl: async () => jsonRes({ data: [{ id: "OTHER-APP" }, { id: "APP-123" }] }),
  });
  check("exact app-id match -> subscribed", r.ok === true && r.subscribed === true);
}
{
  const r = await reconcileWhatsAppWabaSubscription(SUB_INPUT, {
    apiVersion: "v26.0",
    fetchImpl: async () => jsonRes({ data: [{ id: "APP-1234" }, { id: "XAPP-123" }] }),
  });
  check("substring/superstring ids do NOT match -> not subscribed", r.ok === true && r.subscribed === false);
}
{
  const r = await reconcileWhatsAppWabaSubscription(SUB_INPUT, {
    apiVersion: "v26.0",
    fetchImpl: async () => jsonRes({ data: [] }),
  });
  check("empty list -> not subscribed", r.ok === true && r.subscribed === false);
}
{
  // pagination: page1 no match + valid cursor -> page2 match
  const urls = [];
  const r = await reconcileWhatsAppWabaSubscription(SUB_INPUT, {
    apiVersion: "v26.0",
    fetchImpl: async (u) => {
      urls.push(u);
      if (!u.includes("after=")) return jsonRes({ data: [{ id: "OTHER" }], paging: { next: "x", cursors: { after: "CUR_1" } } });
      return jsonRes({ data: [{ id: "APP-123" }] });
    },
  });
  check("paginated match on page 2 -> subscribed", r.ok === true && r.subscribed === true);
  check("after cursor used, GET only", urls.length === 2 && urls[1].includes("after=CUR_1"));
}
{
  const r = await reconcileWhatsAppWabaSubscription(SUB_INPUT, {
    apiVersion: "v26.0",
    fetchImpl: async () => jsonRes({ data: [], paging: { next: "x", cursors: { after: "SAME" } } }),
  });
  check("repeated cursor -> inconclusive", r.ok === false);
}
{
  const r = await reconcileWhatsAppWabaSubscription(SUB_INPUT, {
    apiVersion: "v26.0",
    fetchImpl: async () => jsonRes({ data: "oops" }),
  });
  check("non-array data -> inconclusive", r.ok === false);
}
{
  const r = await reconcileWhatsAppWabaSubscription(SUB_INPUT, {
    apiVersion: "v26.0",
    fetchImpl: async () => { throw new Error("timeout"); },
  });
  check("network error -> inconclusive", r.ok === false);
}
{
  const r = await reconcileWhatsAppWabaSubscription(SUB_INPUT, {
    apiVersion: "v26.0",
    fetchImpl: async () => jsonRes({ error: { code: 200 } }, 403),
  });
  check("HTTP error -> inconclusive", r.ok === false);
}

// ---------- subscribeWhatsAppWaba (POST + reconcile) ----------
console.log("\n== subscribed_apps POST ==");
{
  const r = await subscribeWhatsAppWaba(SUB_INPUT, {
    apiVersion: "v26.0", maxAttempts: 1,
    fetchImpl: async (u, init) => init.method === "POST" ? jsonRes({ success: true }) : jsonRes({ data: [] }),
  });
  check("success:true -> ok", r.ok === true);
}
{
  const r = await subscribeWhatsAppWaba(SUB_INPUT, { apiVersion: "v26.0", maxAttempts: 1, fetchImpl: async () => jsonRes({ success: "true" }) });
  check("success:'true' -> ok", r.ok === true);
}
{
  // 403 definitive — NO reconcile call expected (definitive failures don't reconcile)
  let getCalls = 0;
  const r = await subscribeWhatsAppWaba(SUB_INPUT, {
    apiVersion: "v26.0", maxAttempts: 1,
    fetchImpl: async (u, init) => { if (init.method !== "POST") getCalls++; return jsonRes({ error: { code: 200 } }, 403); },
  });
  check("403 -> no_access definitive, no GET reconcile", !r.ok && r.reason === "no_access" && r.ambiguous === false && getCalls === 0);
}
{
  const r = await subscribeWhatsAppWaba(SUB_INPUT, { apiVersion: "v26.0", maxAttempts: 1, fetchImpl: async () => jsonRes({ error: { code: 190 } }, 401) });
  check("401 -> invalid_token definitive", !r.ok && r.reason === "invalid_token" && r.ambiguous === false);
}
{
  const r = await subscribeWhatsAppWaba(SUB_INPUT, { apiVersion: "v26.0", maxAttempts: 1, fetchImpl: async () => jsonRes({ error: { code: 803 } }, 404) });
  check("404 -> not_found definitive", !r.ok && r.reason === "not_found" && r.ambiguous === false);
}
{
  // 429 retried exactly 3 attempts total then definitive — NO GET reconcile
  let posts = 0, gets = 0;
  const r = await subscribeWhatsAppWaba(SUB_INPUT, {
    apiVersion: "v26.0", maxAttempts: 3, retryDelayMs: 0,
    fetchImpl: async (u, init) => { if (init.method === "POST") { posts++; return jsonRes({ error: { code: 80008 } }, 429); } gets++; return jsonRes({ data: [] }); },
  });
  check("429 -> 3 POST attempts, rate_limited definitive, no reconcile", posts === 3 && gets === 0 && !r.ok && r.reason === "rate_limited" && r.ambiguous === false);
}
{
  // 429 then success on retry
  let posts = 0;
  const r = await subscribeWhatsAppWaba(SUB_INPUT, {
    apiVersion: "v26.0", maxAttempts: 3, retryDelayMs: 0,
    fetchImpl: async (u, init) => init.method === "POST" ? (++posts === 1 ? jsonRes({}, 429) : jsonRes({ success: true })) : jsonRes({ data: [] }),
  });
  check("429 then success -> ok after retry", r.ok === true && posts === 2);
}
{
  // timeout -> NO POST retry; GET reconcile finds app -> ok
  let posts = 0, gets = 0;
  const r = await subscribeWhatsAppWaba(SUB_INPUT, {
    apiVersion: "v26.0", maxAttempts: 3, retryDelayMs: 0,
    fetchImpl: async (u, init) => {
      if (init.method === "POST") { posts++; throw new Error("timeout"); }
      gets++; return jsonRes({ data: [{ id: "APP-123" }] });
    },
  });
  check("timeout -> single POST, GET reconcile match -> ok", r.ok === true && posts === 1 && gets === 1);
}
{
  // timeout -> reconcile no match -> inconclusive ambiguous (NOT success)
  const r = await subscribeWhatsAppWaba(SUB_INPUT, {
    apiVersion: "v26.0", maxAttempts: 3, retryDelayMs: 0,
    fetchImpl: async (u, init) => init.method === "POST" ? (() => { throw new Error("reset"); })() : jsonRes({ data: [{ id: "OTHER" }] }),
  });
  check("timeout + reconcile no-match -> inconclusive ambiguous", !r.ok && r.ambiguous === true && r.reason === "inconclusive");
}
{
  // 5xx -> no POST retry; reconcile fails -> ambiguous
  let posts = 0;
  const r = await subscribeWhatsAppWaba(SUB_INPUT, {
    apiVersion: "v26.0", maxAttempts: 3, retryDelayMs: 0,
    fetchImpl: async (u, init) => { if (init.method === "POST") { posts++; return jsonRes({}, 503); } return jsonRes({}, 503); },
  });
  check("5xx -> single POST, reconcile fails -> ambiguous", posts === 1 && !r.ok && r.ambiguous === true);
}
{
  // malformed 200 -> reconcile -> match -> ok
  const r = await subscribeWhatsAppWaba(SUB_INPUT, {
    apiVersion: "v26.0", maxAttempts: 1, retryDelayMs: 0,
    fetchImpl: async (u, init) => init.method === "POST" ? new Response("garbage{{{", { status: 200 }) : jsonRes({ data: [{ id: "APP-123" }] }),
  });
  check("malformed POST -> reconcile match -> ok", r.ok === true);
}
{
  // 200 without success marker -> reconcile no match -> ambiguous
  const r = await subscribeWhatsAppWaba(SUB_INPUT, {
    apiVersion: "v26.0", maxAttempts: 1, retryDelayMs: 0,
    fetchImpl: async (u, init) => init.method === "POST" ? jsonRes({}) : jsonRes({ data: [] }),
  });
  check("200 w/o success + reconcile empty -> ambiguous", !r.ok && r.ambiguous === true);
}

// ---------- connectWhatsAppForBusiness orchestration ----------
console.log("\n== Orchestration (Phase B2.3) ==");
const INPUT = { wabaId: "WABA-1", phoneNumberId: "PN-1", accessToken: "TOK" };
const rpcLog = [];
const mkAdmin = (rpcImpl) => ({
  rpc: async (name, args) => { rpcLog.push({ name, args }); return rpcImpl ? rpcImpl(name, args) : { data: "conn-1", error: null }; },
});
const okDebug = async () => ({ ok: true, expiresAtIso: "2030-01-01T00:00:00.000Z" });
const okVerify = async () => ({ ok: true, displayPhoneNumber: "+1555", verifiedName: "N" });
const okSub = async () => ({ ok: true });
const base = (over = {}) => ({
  userId: "u1", businessId: "b1", role: "owner", appId: "APP-123", input: INPUT,
  admin: mkAdmin(), verify: okVerify, debugToken: okDebug, subscribe: okSub,
  deletePendingConnection: async () => true, findConnection: async () => null,
  ...over,
});

// full success order
{
  rpcLog.length = 0;
  const order = [];
  const r = await connectWhatsAppForBusiness(base({
    debugToken: async () => { order.push("debug"); return { ok: true, expiresAtIso: "2030-01-01T00:00:00.000Z" }; },
    verify: async () => { order.push("verify"); return { ok: true, displayPhoneNumber: "+1555" }; },
    subscribe: async () => { order.push("subscribe"); return { ok: true }; },
    admin: { rpc: async (n, a) => { order.push("rpc:" + n); rpcLog.push({ name: n, args: a }); return { data: "conn-1", error: null }; } },
  }));
  check("full flow ok", r.ok === true && r.connectionId === "conn-1");
  check("order debug<verify<rpc<subscribe",
    order.join(",") === "debug,verify,rpc:create_whatsapp_connection,subscribe");
  const a = rpcLog[0]?.args ?? {};
  check("p_token_expires_at = Meta debug expiry", a.p_token_expires_at === "2030-01-01T00:00:00.000Z");
  check("p_created_by = server userId", a.p_created_by === "u1");
}

// debug failures -> nothing downstream
for (const reason of ["invalid_token", "wrong_app", "missing_permission", "inconclusive"]) {
  let verifyCalled = false, subCalled = false, rpcCalled = false;
  const r = await connectWhatsAppForBusiness(base({
    debugToken: async () => ({ ok: false, reason }),
    verify: async () => { verifyCalled = true; return { ok: true, displayPhoneNumber: "x" }; },
    subscribe: async () => { subCalled = true; return { ok: true }; },
    admin: { rpc: async () => { rpcCalled = true; return { data: "x", error: null }; } },
  }));
  check(`debug fail '${reason}' -> safe error, nothing downstream`,
    !r.ok && !verifyCalled && !subCalled && !rpcCalled);
}

// verify failure -> subscribe NOT called
{
  let subCalled = false;
  const r = await connectWhatsAppForBusiness(base({ verify: async () => ({ ok: false, reason: "not_in_waba" }), subscribe: async () => { subCalled = true; return { ok: true }; } }));
  check("verify fail -> subscribe NOT called", !r.ok && !subCalled);
}

// definitive subscribe failure -> deletePendingConnection(true) called, error returned
{
  let cleaned = null;
  const r = await connectWhatsAppForBusiness(base({
    subscribe: async () => ({ ok: false, reason: "no_access", ambiguous: false }),
    deletePendingConnection: async (id) => { cleaned = id; return true; },
  }));
  check("definitive subscribe fail -> pending-only cleanup with conn id", !r.ok && cleaned === "conn-1");
  check("definitive subscribe fail -> safe error", !r.ok && r.error.includes("permission"));
}

// cleanup returns false -> NO unrestricted delete attempted, state-change message
{
  let cleaned = null;
  const r = await connectWhatsAppForBusiness(base({
    subscribe: async () => ({ ok: false, reason: "no_access", ambiguous: false }),
    deletePendingConnection: async (id) => { cleaned = id; return false; },
  }));
  check("cleanup false -> state-changed error, no fallback delete", !r.ok && cleaned === "conn-1" && r.error.includes("changed concurrently"));
}

// cleanup throws -> error preserved (not swallowed)
{
  const r = await connectWhatsAppForBusiness(base({
    subscribe: async () => ({ ok: false, reason: "no_access", ambiguous: false }),
    deletePendingConnection: async () => { throw new Error("rpc down"); },
  }));
  check("cleanup error -> preserved in response", !r.ok && r.error.includes("cleanup failed"));
}

// ambiguous subscribe failure -> cleanup NOT called, pending preserved
{
  let cleaned = false;
  const r = await connectWhatsAppForBusiness(base({
    subscribe: async () => ({ ok: false, reason: "inconclusive", ambiguous: true }),
    deletePendingConnection: async () => { cleaned = true; return true; },
  }));
  check("ambiguous subscribe fail -> row preserved, cleanup NOT called", !r.ok && !cleaned && r.error.includes("pending"));
}

// 23505 same-business PENDING -> "already pending" rejection, NO subscribe, NO delete
{
  let subCalled = false, cleaned = false, recreated = false;
  const r = await connectWhatsAppForBusiness(base({
    admin: { rpc: async (n) => { if (n === "create_whatsapp_connection") { recreated = true; return { data: null, error: { code: "23505", message: "dup" } }; } return { data: null, error: null }; } },
    findConnection: async () => ({ id: "existing-1", business_id: "b1", status: "pending" }),
    subscribe: async () => { subCalled = true; return { ok: true }; },
    deletePendingConnection: async () => { cleaned = true; return true; },
  }));
  check("pending 23505 -> 'already pending' error", !r.ok && r.error.includes("already has a pending"));
  check("pending 23505 -> NO subscribe, NO delete, NO recreate", !subCalled && !cleaned && recreated === true);
}

// 23505 cross-tenant -> rejected, subscribe NOT called
{
  let subCalled = false;
  const r = await connectWhatsAppForBusiness(base({
    admin: { rpc: async () => ({ data: null, error: { code: "23505", message: "dup" } }) },
    findConnection: async () => ({ id: "x", business_id: "OTHER-BIZ", status: "pending" }),
    subscribe: async () => { subCalled = true; return { ok: true }; },
  }));
  check("cross-tenant 23505 -> rejected, subscribe NOT called", !r.ok && r.error.includes("another business") && !subCalled);
}

// 23505 non-pending statuses -> rejected
for (const st of ["active", "disconnected", "error"]) {
  let subCalled = false;
  const r = await connectWhatsAppForBusiness(base({
    admin: { rpc: async () => ({ data: null, error: { code: "23505", message: "dup" } }) },
    findConnection: async () => ({ id: "x", business_id: "b1", status: st }),
    subscribe: async () => { subCalled = true; return { ok: true }; },
  }));
  check(`23505 status '${st}' -> rejected, subscribe NOT called`, !r.ok && !subCalled);
}

// member role -> rejected before debug
{
  let dbgCalled = false;
  const r = await connectWhatsAppForBusiness(base({ role: "member", debugToken: async () => { dbgCalled = true; return { ok: true, expiresAtIso: null }; } }));
  check("member -> rejected before debugToken", !r.ok && !dbgCalled);
}

// token never leaks in errors
{
  const errs = [];
  for (const reason of ["invalid_token", "wrong_app", "no_access", "inconclusive"]) {
    const r = await connectWhatsAppForBusiness(base({
      debugToken: async () => ({ ok: false, reason }),
      subscribe: async () => ({ ok: false, reason: "inconclusive", ambiguous: false }),
    }));
    errs.push(r.error);
  }
  check("token absent from all error strings", errs.every(e => !e.includes(INPUT.accessToken)));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
