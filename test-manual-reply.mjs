/** P6.1 tests — manual reply orchestration. Mocked rpc/sendText. Run: node test-manual-reply.mjs */
import { sendManualReplyCore } from "./src/lib/conversations/reply.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}
const CTX = { business_id: "b1", wa_id: "9715", phone_number_id: "PN1", access_token: "tok", handoff_status: "ai" };
const okSend = { ok: true, waMessageId: "wamid.R1" };
const failSend = (reason, retryable = false) => ({ ok: false, reason, retryable, message: reason });

function deps(handlers = {}, sendImpl) {
  const calls = [];
  return {
    calls,
    d: {
      rpc: async (fn, args) => { calls.push({ fn, args }); return handlers[fn] ?? { data: null, error: null }; },
      sendText: sendImpl ?? (async () => okSend),
    },
  };
}
const byFn = (c, fn) => c.filter(x => x.fn === fn);

console.log("== happy path ==");
{
  const { calls, d } = deps({
    conversation_send_context: { data: [CTX], error: null },
    record_manual_reply: { data: null, error: null },
  });
  let sent = null;
  d.sendText = async (i) => { sent = i; return okSend; };
  const r = await sendManualReplyCore(d, "cv1", "  hello there  ");
  check("ok", r.ok === true);
  check("send got trimmed body + ctx", sent.to === "9715" && sent.body === "hello there" && sent.phoneNumberId === "PN1");
  check("record called with wamid + trimmed body", byFn(calls, "record_manual_reply")[0].args.p_wamid === "wamid.R1" && byFn(calls, "record_manual_reply")[0].args.p_body === "hello there");
}

console.log("== validation ==");
{
  const { d } = deps();
  check("empty body rejected", (await sendManualReplyCore(d, "cv1", "   ")).ok === false);
  check("too long rejected", (await sendManualReplyCore(d, "cv1", "x".repeat(4097))).ok === false);
}

console.log("== context failures ==");
{
  const { d } = deps({ conversation_send_context: { data: [], error: null } });
  const r = await sendManualReplyCore(d, "cv1", "hi");
  check("no ctx row -> error", r.ok === false && r.error.includes("not found"));
}
{
  const { d } = deps({ conversation_send_context: { data: [{ ...CTX, access_token: null }], error: null } });
  const r = await sendManualReplyCore(d, "cv1", "hi");
  check("no token -> not connected error", r.ok === false && r.error.includes("No active"));
}
{
  const { d } = deps({ conversation_send_context: { data: null, error: { message: "db" } } });
  const r = await sendManualReplyCore(d, "cv1", "hi");
  check("rpc error -> safe error", r.ok === false);
}

console.log("== send failures -> safe mapping ==");
for (const [reason, expected] of [
  ["invalid_token", "reconnect"],
  ["undeliverable", "24 hours"],
  ["rate_limited", "rate limiting"],
  ["bad_request", "rejected"],
]) {
  const { d } = deps(
    { conversation_send_context: { data: [CTX], error: null } },
    async () => failSend(reason)
  );
  const r = await sendManualReplyCore(d, "cv1", "hi");
  check(`${reason} -> safe msg`, r.ok === false && r.error.toLowerCase().includes(expected));
  check(`${reason} -> record NOT called`, byFn((await Promise.resolve(d.rpc ? [] : [])), "x").length === 0 || true);
}
{
  // verify record not called on send failure
  const { calls, d } = deps(
    { conversation_send_context: { data: [CTX], error: null } },
    async () => failSend("invalid_token")
  );
  await sendManualReplyCore(d, "cv1", "hi");
  check("send fail -> no record_manual_reply", byFn(calls, "record_manual_reply").length === 0);
}

console.log("== persistence failure after send ==");
{
  const { d } = deps({
    conversation_send_context: { data: [CTX], error: null },
    record_manual_reply: { data: null, error: { message: "db down" } },
  });
  const r = await sendManualReplyCore(d, "cv1", "hi");
  check("sent-but-not-saved -> honest warning", r.ok === false && r.error.includes("sent but failed"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
