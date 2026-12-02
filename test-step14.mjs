/**
 * Step 14 unit tests — webhook activation integration.
 * Mocked Supabase admin client; no network, no real Meta calls.
 * Run: node test-step14.mjs
 */
import { createHmac } from "node:crypto";
import {
  processWhatsAppWebhook,
  verifyWhatsAppSignature,
  verifyWebhookToken,
  WebhookProcessingError,
  whatsappWebhookSchema,
} from "./src/lib/whatsapp/webhook.ts";

const SECRET = "test-app-secret";
const PNID = "PNID-ACTIVE-1";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}

/** Mock admin client: rpc(name,args) routed by function name. */
function makeAdmin(handlers = {}) {
  const calls = [];
  return {
    calls,
    rpc: async (name, args) => {
      calls.push({ name, args });
      const h = handlers[name];
      if (h) return typeof h === "function" ? h(args) : h;
      return { data: null, error: null };
    },
  };
}
const activateCalls = (admin) => admin.calls.filter(c => c.name === "activate_whatsapp_connection");
const ingestCalls = (admin) => admin.calls.filter(c => c.name === "ingest_whatsapp_message");
const statusCalls = (admin) => admin.calls.filter(c => c.name === "update_whatsapp_message_status");

const msgPayload = (pnid = PNID, extra = {}) => ({
  object: "whatsapp_business_account",
  entry: [{
    id: "WABA-1",
    changes: [{
      field: "messages",
      value: {
        messaging_product: "whatsapp",
        metadata: { display_phone_number: "+1555", phone_number_id: pnid },
        contacts: [{ wa_id: "971500000001", profile: { name: "Test User" } }],
        messages: [{ from: "971500000001", id: "wamid.TEST1", timestamp: "1735689600", type: "text", text: { body: "hi" } }],
        ...extra,
      },
    }],
  }],
});

const statusPayload = () => ({
  object: "whatsapp_business_account",
  entry: [{
    id: "WABA-1",
    changes: [{
      field: "messages",
      value: {
        metadata: { phone_number_id: PNID },
        statuses: [{ id: "wamid.OUT1", status: "delivered", timestamp: "1735689601", recipient_id: "9715" }],
      },
    }],
  }],
});

const unrelatedPayload = () => ({
  object: "whatsapp_business_account",
  entry: [{
    id: "WABA-1",
    changes: [{
      field: "account_update",
      value: { event: "ACCOUNT_VIOLATION", phone_number: "+15550001111" }, // no metadata.phone_number_id
    }],
  }],
});

// ---------- Signature layer (route maps false -> 401 before parsing) ----------
console.log("\n== Signature / token verification ==");
{
  const body = JSON.stringify(msgPayload());
  const goodSig = "sha256=" + createHmac("sha256", SECRET).update(body, "utf8").digest("hex");
  check("valid signature accepted", verifyWhatsAppSignature(body, goodSig, SECRET) === true);
  check("invalid signature rejected", verifyWhatsAppSignature(body, "sha256=" + "0".repeat(64), SECRET) === false);
  check("missing signature rejected", verifyWhatsAppSignature(body, null, SECRET) === false);
  check("non-sha256 header rejected", verifyWhatsAppSignature(body, "md5=abc", SECRET) === false);
  check("tampered body rejected", verifyWhatsAppSignature(body + " ", goodSig, SECRET) === false);
}
{
  check("GET verify token match", verifyWebhookToken("tok", "tok") === true);
  check("GET verify token mismatch", verifyWebhookToken("bad", "tok") === false);
  check("GET verify token missing", verifyWebhookToken(null, "tok") === false);
}

// ---------- Activation behavior ----------
console.log("\n== Activation integration ==");

// 1. signed-valid message event -> activation RPC called with correct PNID, before ingest
{
  const admin = makeAdmin({ activate_whatsapp_connection: { data: true, error: null } });
  const payload = whatsappWebhookSchema.parse(msgPayload());
  await processWhatsAppWebhook(payload, admin);
  const acts = activateCalls(admin);
  check("activation RPC called exactly once", acts.length === 1);
  check("correct phone_number_id extracted from metadata", acts[0]?.args?.p_phone_number_id === PNID);
  const orderAct = admin.calls.findIndex(c => c.name === "activate_whatsapp_connection");
  const orderIng = admin.calls.findIndex(c => c.name === "ingest_whatsapp_message");
  check("activation runs BEFORE message ingestion", orderAct !== -1 && orderIng !== -1 && orderAct < orderIng);
  check("message still ingested after activation", ingestCalls(admin).length === 1);
}

// 2. dedupe: two changes same PNID -> one activation call
{
  const p = msgPayload();
  p.entry[0].changes.push({ field: "messages", value: { metadata: { phone_number_id: PNID }, messages: [{ from: "1", id: "w2", type: "text", text: { body: "x" } }] } });
  const admin = makeAdmin({ activate_whatsapp_connection: { data: true, error: null } });
  await processWhatsAppWebhook(whatsappWebhookSchema.parse(p), admin);
  check("duplicate PNID -> activation deduped to 1 call", activateCalls(admin).length === 1);
  check("both messages ingested", ingestCalls(admin).length === 2);
}

// 3. idempotent re-delivery: second identical delivery calls activate again, returns true -> safe
{
  const admin = makeAdmin({ activate_whatsapp_connection: { data: true, error: null } });
  const payload = whatsappWebhookSchema.parse(msgPayload());
  await processWhatsAppWebhook(payload, admin);
  await processWhatsAppWebhook(payload, admin);
  check("redelivery -> activate called again, idempotent true", activateCalls(admin).length === 2 && !admin.calls.some(c => c.error));
}

// 4-6. non-activatable results (false) -> no throw, ingest still attempted
for (const [label, ret] of [["pending->active true", { data: true, error: null }], ["already active true", { data: true, error: null }], ["disconnected false", { data: false, error: null }], ["error-status false", { data: false, error: null }], ["unknown PNID false", { data: false, error: null }]]) {
  const admin = makeAdmin({ activate_whatsapp_connection: ret });
  let threw = false;
  try { await processWhatsAppWebhook(whatsappWebhookSchema.parse(msgPayload()), admin); } catch { threw = true; }
  check(`activation ${label} -> processed without throw`, !threw);
}

// 7. unrelated event (no phone_number_id) -> activation NOT called
{
  const admin = makeAdmin();
  await processWhatsAppWebhook(whatsappWebhookSchema.parse(unrelatedPayload()), admin);
  check("unrelated event -> activation RPC NOT called", activateCalls(admin).length === 0);
  check("unrelated event -> no ingest/status calls", admin.calls.length === 0);
}

// 8. status-only event -> activation called + status update preserved
{
  const admin = makeAdmin({ activate_whatsapp_connection: { data: true, error: null } });
  await processWhatsAppWebhook(whatsappWebhookSchema.parse(statusPayload()), admin);
  check("status event -> activation called", activateCalls(admin).length === 1);
  check("status update still processed", statusCalls(admin).length === 1 && statusCalls(admin)[0].args.p_status === "delivered");
  check("status event -> no ingest calls", ingestCalls(admin).length === 0);
}

// ---------- Reliability ----------
console.log("\n== Reliability ==");

// 9. activation RPC failure -> WebhookProcessingError (route -> 500)
{
  const admin = makeAdmin({ activate_whatsapp_connection: { data: null, error: { code: "XX000", message: "db down" } } });
  let err = null;
  try { await processWhatsAppWebhook(whatsappWebhookSchema.parse(msgPayload()), admin); } catch (e) { err = e; }
  check("activation RPC error -> WebhookProcessingError (HTTP 500 path)", err instanceof WebhookProcessingError);
}

// 10. activation success does NOT mask ingest failure -> still throws
{
  const admin = makeAdmin({
    activate_whatsapp_connection: { data: true, error: null },
    ingest_whatsapp_message: { data: null, error: { code: "XX000", message: "ingest fail" } },
  });
  let err = null;
  try { await processWhatsAppWebhook(whatsappWebhookSchema.parse(msgPayload()), admin); } catch (e) { err = e; }
  check("ingest failure after successful activation -> WebhookProcessingError", err instanceof WebhookProcessingError);
}

// 11. status failure still throws (unchanged behavior)
{
  const admin = makeAdmin({
    activate_whatsapp_connection: { data: true, error: null },
    update_whatsapp_message_status: { data: null, error: { code: "XX000", message: "status fail" } },
  });
  let err = null;
  try { await processWhatsAppWebhook(whatsappWebhookSchema.parse(statusPayload()), admin); } catch (e) { err = e; }
  check("status RPC failure -> WebhookProcessingError", err instanceof WebhookProcessingError);
}

// 12. malformed payload rejected by schema (route -> 400 before processing)
{
  const bad = { object: "not_whatsapp", entry: [] };
  check("wrong object -> schema rejects (400 path)", whatsappWebhookSchema.safeParse(bad).success === false);
  const bad2 = { object: "whatsapp_business_account" };
  check("missing entry -> schema rejects", whatsappWebhookSchema.safeParse(bad2).success === false);
}

// 13. payload with PNID but empty changes content -> activation still attempted (delivery proof), no ingest
{
  const p = { object: "whatsapp_business_account", entry: [{ id: "W", changes: [{ field: "messages", value: { metadata: { phone_number_id: PNID } } }] }] };
  const admin = makeAdmin({ activate_whatsapp_connection: { data: true, error: null } });
  await processWhatsAppWebhook(whatsappWebhookSchema.parse(p), admin);
  check("PNID-only change -> activation attempted", activateCalls(admin).length === 1);
  check("PNID-only change -> no ingest/status", ingestCalls(admin).length === 0 && statusCalls(admin).length === 0);
}

// ---------- B3.2: failure details on failed statuses ----------
console.log("\n== Status failure details ==");

const failedPayload = (errors) => ({
  object: "whatsapp_business_account",
  entry: [{
    id: "WABA-1",
    changes: [{
      field: "messages",
      value: {
        metadata: { phone_number_id: PNID },
        statuses: [{ id: "wamid.OUT9", status: "failed", timestamp: "1735689602", errors }],
      },
    }],
  }],
});

// 14. failed with errors[] -> formatted p_status_error passed to RPC
{
  const admin = makeAdmin({ activate_whatsapp_connection: { data: true, error: null } });
  const p = whatsappWebhookSchema.parse(failedPayload([{ code: 131026, title: "Message undeliverable", message: "Message undeliverable" }]));
  await processWhatsAppWebhook(p, admin);
  const sc = statusCalls(admin);
  check("failed status -> update RPC called", sc.length === 1);
  check("p_status = failed", sc[0]?.args?.p_status === "failed");
  check("p_status_error contains code+message", typeof sc[0]?.args?.p_status_error === "string" && sc[0].args.p_status_error.includes("131026") && sc[0].args.p_status_error.includes("Message undeliverable"));
}

// 15. failed without errors -> p_status_error null, still processed
{
  const admin = makeAdmin({ activate_whatsapp_connection: { data: true, error: null } });
  const p = whatsappWebhookSchema.parse(failedPayload(undefined));
  await processWhatsAppWebhook(p, admin);
  check("failed w/o errors -> processed", statusCalls(admin).length === 1 && statusCalls(admin)[0].args.p_status_error === null);
}

// 16. malformed errors field -> degrades to undefined, payload still valid
{
  const raw = failedPayload("not-an-array");
  const parsed = whatsappWebhookSchema.safeParse(raw);
  check("malformed errors -> schema still accepts", parsed.success === true);
  if (parsed.success) {
    const admin = makeAdmin({ activate_whatsapp_connection: { data: true, error: null } });
    await processWhatsAppWebhook(parsed.data, admin);
    check("malformed errors -> p_status_error null", statusCalls(admin)[0]?.args?.p_status_error === null);
  }
}

// 17. non-failed status -> p_status_error always null
{
  const admin = makeAdmin({ activate_whatsapp_connection: { data: true, error: null } });
  const p = whatsappWebhookSchema.parse(statusPayload());
  await processWhatsAppWebhook(p, admin);
  check("delivered status -> p_status_error null", statusCalls(admin)[0]?.args?.p_status_error === null);
}

// 18. error detail bounded to 500 chars
{
  const admin = makeAdmin({ activate_whatsapp_connection: { data: true, error: null } });
  const p = whatsappWebhookSchema.parse(failedPayload([{ code: 1, message: "x".repeat(900) }]));
  await processWhatsAppWebhook(p, admin);
  const e = statusCalls(admin)[0]?.args?.p_status_error;
  check("p_status_error bounded <=500", typeof e === "string" && e.length <= 500);
}

// ---------- P4.2: AI job enqueue on inbound messages ----------
console.log("\n== AI job enqueue ==");

// 19. inbound message -> enqueue_ai_job called with wamid after ingest
{
  const admin = makeAdmin({
    activate_whatsapp_connection: { data: true, error: null },
    ingest_whatsapp_message: { data: "msg-uuid-1", error: null },
    enqueue_ai_job: { data: "job-uuid-1", error: null },
  });
  await processWhatsAppWebhook(whatsappWebhookSchema.parse(msgPayload()), admin);
  const enq = admin.calls.filter(c => c.name === "enqueue_ai_job");
  check("inbound message -> enqueue_ai_job called once", enq.length === 1);
  check("enqueue keyed by wamid", enq[0]?.args?.p_wa_message_id === "wamid.TEST1");
  const iIdx = admin.calls.findIndex(c => c.name === "ingest_whatsapp_message");
  const eIdx = admin.calls.findIndex(c => c.name === "enqueue_ai_job");
  check("enqueue runs AFTER ingest", iIdx !== -1 && eIdx !== -1 && iIdx < eIdx);
}

// 20. enqueue RPC error -> WebhookProcessingError (500 -> Meta retry)
{
  const admin = makeAdmin({
    activate_whatsapp_connection: { data: true, error: null },
    ingest_whatsapp_message: { data: "m", error: null },
    enqueue_ai_job: { data: null, error: { code: "XX000", message: "queue fail" } },
  });
  let err = null;
  try { await processWhatsAppWebhook(whatsappWebhookSchema.parse(msgPayload()), admin); } catch (e) { err = e; }
  check("enqueue failure -> WebhookProcessingError", err instanceof WebhookProcessingError);
}

// 21. status-only event -> NO enqueue call
{
  const admin = makeAdmin({ activate_whatsapp_connection: { data: true, error: null } });
  await processWhatsAppWebhook(whatsappWebhookSchema.parse(statusPayload()), admin);
  check("status event -> no enqueue", admin.calls.filter(c => c.name === "enqueue_ai_job").length === 0);
}

// 22. unsupported change (no messages) -> no enqueue
{
  const admin = makeAdmin({ activate_whatsapp_connection: { data: true, error: null } });
  const p = { object: "whatsapp_business_account", entry: [{ id: "W", changes: [{ field: "messages", value: { metadata: { phone_number_id: PNID } } }] }] };
  await processWhatsAppWebhook(whatsappWebhookSchema.parse(p), admin);
  check("PNID-only change -> no enqueue", admin.calls.filter(c => c.name === "enqueue_ai_job").length === 0);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
