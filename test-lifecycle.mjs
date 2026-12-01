/**
 * Phase B3.1 tests — lifecycle server-action core (disconnect/remove).
 * Mocked rpc only; verifies correct RPC name/args, auth gating, error mapping,
 * and that exactly one RPC is invoked per action. Run: node test-lifecycle.mjs
 */
import {
  disconnectWhatsAppConnection,
  removeWhatsAppConnection,
} from "./src/lib/whatsapp/lifecycle.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}

const CID = "123e4567-e89b-42d3-a456-426614174000";
const UID = "user-abc";

function rpcSpy(result = { error: null }) {
  const calls = [];
  const rpc = async (fn, args) => {
    calls.push({ fn, args });
    return result;
  };
  return { rpc, calls };
}

// ---------- disconnect ----------
console.log("\n== disconnect ==");
{
  const { rpc, calls } = rpcSpy();
  const r = await disconnectWhatsAppConnection({ userId: UID, connectionId: CID, rpc });
  check("owner disconnect -> ok", r.ok === true);
  check("calls set_whatsapp_connection_status once", calls.length === 1 && calls[0].fn === "set_whatsapp_connection_status");
  check("args carry connection id + disconnected", calls[0].args.p_connection_id === CID && calls[0].args.p_status === "disconnected");
}
{
  const { rpc, calls } = rpcSpy();
  const r = await disconnectWhatsAppConnection({ userId: null, connectionId: CID, rpc });
  check("unauthenticated -> rejected before RPC", r.ok === false && calls.length === 0);
}
{
  const { rpc, calls } = rpcSpy({ error: { code: "42501", message: "Only owners and admins can manage WhatsApp connections" } });
  const r = await disconnectWhatsAppConnection({ userId: UID, connectionId: CID, rpc });
  check("member/unauthorized -> safe error", r.ok === false && /owners and admins/.test(r.error));
  check("rpc still invoked (DB is authority)", calls.length === 1);
}
{
  const { rpc } = rpcSpy({ error: { code: "P0002", message: "Connection not found" } });
  const r = await disconnectWhatsAppConnection({ userId: UID, connectionId: CID, rpc });
  check("missing connection -> not found", r.ok === false && /not found/i.test(r.error));
}
{
  const { rpc } = rpcSpy({ error: { code: "28000", message: "Not authenticated" } });
  const r = await disconnectWhatsAppConnection({ userId: UID, connectionId: CID, rpc });
  check("28000 -> session expired", r.ok === false && /session has expired/i.test(r.error));
}
{
  const { rpc } = rpcSpy({ error: { code: "XX000", message: "internal boom secret-detail" } });
  const r = await disconnectWhatsAppConnection({ userId: UID, connectionId: CID, rpc });
  check("db failure -> generic safe error", r.ok === false && !/boom|secret-detail/.test(r.error));
}

// ---------- remove ----------
console.log("\n== remove ==");
{
  const { rpc, calls } = rpcSpy();
  const r = await removeWhatsAppConnection({ userId: UID, connectionId: CID, rpc });
  check("owner remove -> ok", r.ok === true);
  check("calls remove_whatsapp_connection once", calls.length === 1 && calls[0].fn === "remove_whatsapp_connection");
  check("args carry connection id only", calls[0].args.p_connection_id === CID && Object.keys(calls[0].args).length === 1);
}
{
  const { rpc, calls } = rpcSpy();
  const r = await removeWhatsAppConnection({ userId: null, connectionId: CID, rpc });
  check("unauthenticated -> rejected before RPC", r.ok === false && calls.length === 0);
}
{
  const { rpc, calls } = rpcSpy({ error: { code: "42501", message: "Only owners and admins can manage WhatsApp connections" } });
  const r = await removeWhatsAppConnection({ userId: UID, connectionId: CID, rpc });
  check("member/unauthorized -> safe error", r.ok === false && /owners and admins/.test(r.error));
  check("rpc still invoked", calls.length === 1);
}
{
  const { rpc } = rpcSpy({ error: { code: "P0002", message: "Connection not found" } });
  const r = await removeWhatsAppConnection({ userId: UID, connectionId: CID, rpc });
  check("missing connection -> not found", r.ok === false && /not found/i.test(r.error));
}
{
  const { rpc } = rpcSpy({ error: { code: "XX000", message: "vault exploded" } });
  const r = await removeWhatsAppConnection({ userId: UID, connectionId: CID, rpc });
  check("db failure -> generic safe error", r.ok === false && !/vault|exploded/.test(r.error));
}

// ---------- cross-action isolation ----------
console.log("\n== isolation ==");
{
  const d = rpcSpy(); const m = rpcSpy();
  await disconnectWhatsAppConnection({ userId: UID, connectionId: CID, rpc: d.rpc });
  check("disconnect never calls remove_whatsapp_connection", d.calls.every(c => c.fn !== "remove_whatsapp_connection"));
  await removeWhatsAppConnection({ userId: UID, connectionId: CID, rpc: m.rpc });
  check("remove never calls set_whatsapp_connection_status", m.calls.every(c => c.fn !== "set_whatsapp_connection_status"));
}
{
  // No businessId/userId/role is ever sent to the RPC — args are fixed.
  const { rpc, calls } = rpcSpy();
  await disconnectWhatsAppConnection({ userId: UID, connectionId: CID, rpc });
  await removeWhatsAppConnection({ userId: UID, connectionId: CID, rpc });
  const keys = new Set(calls.flatMap(c => Object.keys(c.args)));
  check("no tenant/authz fields leak into RPC args", !keys.has("business_id") && !keys.has("businessId") && !keys.has("user_id") && !keys.has("role"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
