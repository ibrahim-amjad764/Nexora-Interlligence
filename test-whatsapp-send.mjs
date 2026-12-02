/** P4.4 tests — WhatsApp send client. Mocked fetchImpl. Run: node test-whatsapp-send.mjs */
import { sendWhatsAppText } from "./src/lib/whatsapp/send.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}
const IN = { phoneNumberId: "PN123", token: "tok-SECRET", to: "9715", body: "Hi!" };
const jsonRes = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
const okBody = { messages: [{ id: "wamid.OUT1" }] };
function spy(r) { const c = []; return { c, f: async (u, i) => { c.push({ u, i }); return r(u, i); } }; }

console.log("== request shape ==");
{
  const { c, f } = spy(() => jsonRes(okBody));
  const r = await sendWhatsAppText(IN, { fetchImpl: f });
  check("ok -> wamid", r.ok && r.waMessageId === "wamid.OUT1");
  check("graph messages endpoint", c[0].u.includes("/PN123/messages") && c[0].u.startsWith("https://graph.facebook.com/"));
  check("bearer auth", c[0].i.headers.Authorization === "Bearer tok-SECRET");
  const b = JSON.parse(c[0].i.body);
  check("whatsapp payload", b.messaging_product === "whatsapp" && b.to === "9715" && b.type === "text" && b.text.body === "Hi!");
  check("token not in url/body", !c[0].u.includes("tok-SECRET") && !c[0].i.body.includes("tok-SECRET"));
}
{
  const { f } = spy(() => jsonRes(okBody));
  const r = await sendWhatsAppText({ ...IN, token: "" }, { fetchImpl: f });
  check("empty token -> invalid_token, no fetch", !r.ok && r.reason === "invalid_token" && r.retryable === false);
  const r2 = await sendWhatsAppText({ ...IN, body: "  " }, { fetchImpl: f });
  check("empty body -> bad_request", !r2.ok && r2.reason === "bad_request");
}

console.log("== error classification ==");
const cases = [
  [401, { error: { code: 190, message: "bad token" } }, "invalid_token", false],
  [400, { error: { code: 131047, message: "24h window" } }, "undeliverable", false],
  [400, { error: { code: 131026, message: "cannot deliver" } }, "undeliverable", false],
  [400, { error: { code: 100, message: "bad param" } }, "bad_request", false],
  [429, { error: { code: 4, message: "rate" } }, "rate_limited", true],
  [500, { error: { code: 2, message: "oops" } }, "provider_error", true],
  [503, { error: { code: 2, message: "oops" } }, "provider_error", true],
];
for (const [status, body, reason, retryable] of cases) {
  const { f } = spy(() => jsonRes(body, status));
  const r = await sendWhatsAppText(IN, { fetchImpl: f });
  check(`HTTP ${status} code ${body.error.code} -> ${reason}`, !r.ok && r.reason === reason && r.retryable === retryable);
}
{
  const { f } = spy(() => jsonRes({ foo: 1 }, 200));
  const r = await sendWhatsAppText(IN, { fetchImpl: f });
  check("no messages array -> invalid_response", !r.ok && r.reason === "invalid_response" && r.retryable === true);
}
{
  const { f } = spy(() => new Response("junk", { status: 200 }));
  const r = await sendWhatsAppText(IN, { fetchImpl: f });
  check("malformed json 200 -> invalid_response", !r.ok && r.reason === "invalid_response");
}
{
  const te = new Error("t"); te.name = "TimeoutError";
  const { f } = spy(() => { throw te; });
  const r = await sendWhatsAppText(IN, { fetchImpl: f });
  check("timeout -> timeout retryable", !r.ok && r.reason === "timeout" && r.retryable === true);
}
{
  const { f } = spy(() => { throw new Error("ECONNRESET"); });
  const r = await sendWhatsAppText(IN, { fetchImpl: f });
  check("network throw -> network_error retryable", !r.ok && r.reason === "network_error" && r.retryable === true);
}
{
  // secret never in error message
  const { f } = spy(() => jsonRes({ error: { code: 190, message: "token tok-SECRET invalid" } }, 401));
  const r = await sendWhatsAppText(IN, { fetchImpl: f });
  check("error message has no token", !r.ok && !r.message.includes("tok-SECRET"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
