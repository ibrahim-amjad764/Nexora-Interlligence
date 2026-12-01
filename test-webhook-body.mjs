/**
 * B3.3 tests — bounded webhook body reader + byte-exact signature.
 * Real Request/ReadableStream objects; no source-string assertions.
 * Run: node test-webhook-body.mjs
 */
import { createHmac } from "node:crypto";
import {
  readBoundedWebhookBody,
  verifyWhatsAppSignature,
  WEBHOOK_MAX_BODY_BYTES,
} from "./src/lib/whatsapp/webhook.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}

const LIMIT = WEBHOOK_MAX_BODY_BYTES;
const enc = new TextEncoder();

function reqWithStream(chunks, headers = {}) {
  const stream = new ReadableStream({
    start(c) { for (const ch of chunks) c.enqueue(ch); c.close(); },
  });
  return new Request("http://localhost/api/webhooks/whatsapp", {
    method: "POST",
    body: stream,
    duplex: "half",
    headers,
  });
}
const reqWithString = (s, headers = {}) =>
  new Request("http://localhost/api/webhooks/whatsapp", {
    method: "POST",
    body: s,
    headers,
  });

console.log("\n== Content-Length fast path ==");
{
  // Fake request whose body.getReader throws — proves the declared-length
  // fast path returns before the stream is ever touched.
  let touched = false;
  const fakeReq = {
    headers: new Headers({ "content-length": String(LIMIT + 1) }),
    body: {
      getReader() { touched = true; throw new Error("must not be read"); },
    },
  };
  const r = await readBoundedWebhookBody(fakeReq);
  check("declared > 1MiB -> too_large", r.ok === false && r.reason === "too_large");
  check("body stream never read", touched === false);
}
{
  const r = await readBoundedWebhookBody(reqWithString("hello", { "content-length": "5" }));
  check("declared <= limit -> read normally", r.ok === true && r.body.byteLength === 5);
}

console.log("\n== Exact boundary ==");
{
  const body = new Uint8Array(LIMIT).fill(0x61);
  const r = await readBoundedWebhookBody(reqWithStream([body], { "content-length": String(LIMIT) }));
  check("exactly 1 MiB -> accepted", r.ok === true && r.body.byteLength === LIMIT);
}
{
  const body = new Uint8Array(LIMIT + 1).fill(0x61);
  const r = await readBoundedWebhookBody(reqWithStream([body])); // no content-length
  check("1 MiB + 1 byte (stream) -> too_large", r.ok === false && r.reason === "too_large");
}

console.log("\n== Chunked / missing Content-Length ==");
{
  // 3 chunks each under limit, total over.
  const chunk = new Uint8Array(400_000).fill(0x62);
  const r = await readBoundedWebhookBody(reqWithStream([chunk, chunk, chunk]));
  check("multi-chunk over limit -> too_large", r.ok === false && r.reason === "too_large");
}
{
  const r = await readBoundedWebhookBody(reqWithStream([enc.encode('{"a":1}')]));
  check("small chunked body -> ok", r.ok === true && r.body.byteLength === 7);
}

console.log("\n== Byte counting (not characters) ==");
{
  // '€' = 3 UTF-8 bytes. 400_000 chars = 1_200_000 bytes > limit even though
  // char count (400k) is far below it.
  const euro = "€".repeat(400_000);
  const r = await readBoundedWebhookBody(reqWithString(euro)); // Request sets content-length automatically
  check("multibyte body counted by bytes -> too_large", r.ok === false && r.reason === "too_large");
}
{
  const euro = "€".repeat(100_000); // 300_000 bytes < limit
  const r = await readBoundedWebhookBody(reqWithString(euro));
  check("multibyte under byte limit -> ok", r.ok === true && r.body.byteLength === 300_000);
}

console.log("\n== Read failure ==");
{
  const stream = new ReadableStream({
    start(c) { c.enqueue(enc.encode("partial")); },
    pull() { throw new Error("socket reset"); },
  });
  const req = new Request("http://x/", { method: "POST", body: stream, duplex: "half" });
  const r = await readBoundedWebhookBody(req);
  check("stream read failure -> read_error (no leak)", r.ok === false && r.reason === "read_error");
}
{
  const req = new Request("http://x/", { method: "POST" }); // no body
  const r = await readBoundedWebhookBody(req);
  check("no body -> empty ok", r.ok === true && r.body.byteLength === 0);
}

console.log("\n== Byte-exact signature ==");
{
  const SECRET = "s3cret";
  const payload = '{"object":"whatsapp_business_account","euro":"€"}';
  const bytes = enc.encode(payload);
  const sig = "sha256=" + createHmac("sha256", SECRET).update(bytes).digest("hex");
  check("Uint8Array body -> signature verifies", verifyWhatsAppSignature(bytes, sig, SECRET) === true);
  check("string body -> signature verifies (back-compat)", verifyWhatsAppSignature(payload, sig, SECRET) === true);
  const tampered = new Uint8Array(bytes); tampered[5] ^= 0xff;
  check("tampered bytes -> rejected", verifyWhatsAppSignature(tampered, sig, SECRET) === false);
  check("missing sig -> rejected", verifyWhatsAppSignature(bytes, null, SECRET) === false);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
