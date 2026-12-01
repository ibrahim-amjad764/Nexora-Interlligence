/**
 * B3.3 route-level HTTP tests — real POST /api/webhooks/whatsapp on the local
 * dev server. Reads LOCAL dev secrets from .env.local (never real Meta creds,
 * never printed). Requires: next dev -p 3100 with META_APP_ID set.
 * Run: node test-webhook-route.mjs
 */
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split("\n")
    .filter(l => l && !l.startsWith("#") && l.includes("="))
    .map(l => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const SECRET = env.META_APP_SECRET;
const BASE = process.env.WEBHOOK_BASE ?? "http://localhost:3100";
const LIMIT = 1_048_576;

let passed = 0, failed = 0;
function check(name, cond, extra = "") {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${extra}`); }
}

const sign = (body) =>
  "sha256=" + createHmac("sha256", SECRET).update(body).digest("hex");

const validPayload = JSON.stringify({
  object: "whatsapp_business_account",
  entry: [{
    id: "WABA-X",
    changes: [{
      field: "messages",
      value: { metadata: { phone_number_id: "PNID-ROUTE-TEST-UNKNOWN" } }, // unroutable -> safe 200
    }],
  }],
});

async function post(body, { signBody = true, headers = {} } = {}) {
  const h = { "content-type": "application/json", ...headers };
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  if (signBody) h["x-hub-signature-256"] = sign(payload);
  const res = await fetch(`${BASE}/api/webhooks/whatsapp`, {
    method: "POST", headers: h, body: payload,
  });
  return res.status;
}

console.log(`\n== Route: ${BASE}/api/webhooks/whatsapp ==`);

// 1. Oversized declared+actual body -> 413
{
  const big = "x".repeat(LIMIT + 100);
  const status = await post(big, { signBody: false });
  check("body > 1 MiB -> 413", status === 413, `got ${status}`);
}

// 2. Streamed body > 1 MiB, chunked (no content-length) -> 413
{
  const chunk = new Uint8Array(400_000).fill(0x61);
  const stream = new ReadableStream({
    start(c) { c.enqueue(chunk); c.enqueue(chunk); c.enqueue(chunk); c.enqueue(chunk); c.close(); },
  });
  const res = await fetch(`${BASE}/api/webhooks/whatsapp`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=deadbeef" },
    body: stream,
    duplex: "half",
  });
  check("chunked stream > 1 MiB -> 413", res.status === 413, `got ${res.status}`);
}

// 3. Exactly 1 MiB + invalid signature -> 401 (proves size guard passed)
{
  const exact = "x".repeat(LIMIT);
  const res = await fetch(`${BASE}/api/webhooks/whatsapp`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + "0".repeat(64) },
    body: exact,
  });
  check("exactly 1 MiB + bad sig -> 401 (size guard passed)", res.status === 401, `got ${res.status}`);
}

// 4. Invalid signature, normal size -> 401
{
  const status = await post(validPayload, { signBody: false });
  check("missing signature -> 401", status === 401, `got ${status}`);
  const bad = await fetch(`${BASE}/api/webhooks/whatsapp`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + "f".repeat(64) },
    body: validPayload,
  });
  check("wrong signature -> 401", bad.status === 401, `got ${bad.status}`);
}

// 5. Valid signature + invalid JSON -> 400
{
  const notJson = "this is not json {{{";
  const res = await fetch(`${BASE}/api/webhooks/whatsapp`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": sign(notJson) },
    body: notJson,
  });
  check("valid sig + invalid JSON -> 400", res.status === 400, `got ${res.status}`);
}

// 6. Valid signed JSON, unroutable event -> safe 200
{
  const status = await post(validPayload);
  check("valid signed unroutable payload -> 200", status === 200, `got ${status}`);
}

// 7. Valid signature + valid JSON but wrong object -> 400 (schema)
{
  const wrongObj = JSON.stringify({ object: "page", entry: [] });
  const status = await post(wrongObj);
  check("valid sig + schema-invalid payload -> 400", status === 400, `got ${status}`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
