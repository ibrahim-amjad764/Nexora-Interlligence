/**
 * P4.1 tests — OpenRouter client + env validation. Mocked fetchImpl; no live
 * calls. Run: node test-openrouter.mjs
 */
import {
  generateChatCompletion,
  OPENROUTER_ENDPOINT,
  DEFAULT_OPENROUTER_MODEL,
} from "./src/lib/ai/openrouter.ts";
import { getServerEnv } from "./src/lib/env.server.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}

const KEY = "sk-or-test-key-SECRET";
const MSGS = [
  { role: "system", content: "You are helpful." },
  { role: "user", content: "Hi" },
];
const jsonRes = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const okBody = {
  choices: [{ message: { role: "assistant", content: "Hello!" }, finish_reason: "stop" }],
  model: "openai/gpt-4o-mini",
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.0001 },
};

function spy(responder) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return responder(url, init);
  };
  return { calls, fetchImpl };
}

console.log("\n== Request shape ==");
{
  const { calls, fetchImpl } = spy(() => jsonRes(okBody));
  const r = await generateChatCompletion(
    { messages: MSGS, maxTokens: 100, temperature: 0.5 },
    { apiKey: KEY, fetchImpl }
  );
  check("ok result", r.ok === true && r.text === "Hello!");
  check("POST to fixed endpoint", calls[0].url === OPENROUTER_ENDPOINT && calls[0].init.method === "POST");
  check("Bearer auth header", calls[0].init.headers.Authorization === `Bearer ${KEY}`);
  const sent = JSON.parse(calls[0].init.body);
  check("primary model default", sent.model === DEFAULT_OPENROUTER_MODEL);
  check("models array = [primary]", Array.isArray(sent.models) && sent.models.length === 1 && sent.models[0] === DEFAULT_OPENROUTER_MODEL);
  check("messages passthrough", sent.messages.length === 2 && sent.messages[1].content === "Hi");
  check("max_tokens + temperature passthrough", sent.max_tokens === 100 && sent.temperature === 0.5);
  check("usage include requested", sent.usage?.include === true);
  check("key NOT in body", !calls[0].init.body.includes(KEY));
}
{
  const { calls, fetchImpl } = spy(() => jsonRes(okBody));
  await generateChatCompletion({ messages: MSGS }, {
    apiKey: KEY, model: "anthropic/claude-x", fallbackModel: "openai/gpt-4o",
    fetchImpl,
  });
  const sent = JSON.parse(calls[0].init.body);
  check("custom primary model", sent.model === "anthropic/claude-x");
  check("fallback appended to models[]", sent.models.length === 2 && sent.models[1] === "openai/gpt-4o");
}

console.log("\n== Success parsing ==");
{
  const { fetchImpl } = spy(() => jsonRes(okBody));
  const r = await generateChatCompletion({ messages: MSGS }, { apiKey: KEY, fetchImpl });
  check("usage tokens extracted", r.ok && r.usage?.promptTokens === 10 && r.usage?.completionTokens === 5 && r.usage?.totalTokens === 15);
  check("usage cost extracted", r.ok && r.usage?.cost === 0.0001);
  check("model echo", r.ok && r.model === "openai/gpt-4o-mini");
  check("finishReason", r.ok && r.finishReason === "stop");
}
{
  const { fetchImpl } = spy(() => jsonRes({ choices: [{ message: { content: "" } }] }));
  const r = await generateChatCompletion({ messages: MSGS }, { apiKey: KEY, fetchImpl });
  check("empty content -> invalid_response", !r.ok && r.reason === "invalid_response");
}
{
  const { fetchImpl } = spy(() => jsonRes({ choices: [{ message: {} }] }));
  const r = await generateChatCompletion({ messages: MSGS }, { apiKey: KEY, fetchImpl });
  check("missing content -> invalid_response", !r.ok && r.reason === "invalid_response");
}
{
  const { fetchImpl } = spy(() => new Response("not json", { status: 200 }));
  const r = await generateChatCompletion({ messages: MSGS }, { apiKey: KEY, fetchImpl });
  check("malformed JSON on 200 -> invalid_response", !r.ok && r.reason === "invalid_response" && r.retryable === true);
}

console.log("\n== HTTP error classification ==");
const cases = [
  [400, "bad_request", false],
  [401, "invalid_key", false],
  [402, "payment_required", false],
  [403, "forbidden", false],
  [408, "timeout", true],
  [429, "rate_limited", true],
  [500, "provider_error", true],
  [503, "provider_error", true],
];
for (const [status, reason, retryable] of cases) {
  const { fetchImpl } = spy(() => jsonRes({ error: { code: status, message: "err" } }, status));
  const r = await generateChatCompletion({ messages: MSGS }, { apiKey: KEY, fetchImpl });
  check(`HTTP ${status} -> ${reason} (retryable=${retryable})`, !r.ok && r.reason === reason && r.retryable === retryable);
}
{
  // Embedded error body on a 200
  const { fetchImpl } = spy(() => jsonRes({ error: { code: 429, message: "slow down" } }, 200));
  const r = await generateChatCompletion({ messages: MSGS }, { apiKey: KEY, fetchImpl });
  check("embedded error.code 429 -> rate_limited", !r.ok && r.reason === "rate_limited");
}
{
  // Embedded error without usable code falls back to HTTP status classification
  const { fetchImpl } = spy(() => jsonRes({ error: { message: "weird" } }, 402));
  const r = await generateChatCompletion({ messages: MSGS }, { apiKey: KEY, fetchImpl });
  check("embedded error no-code on 402 -> payment_required", !r.ok && r.reason === "payment_required");
}

console.log("\n== Network / timeout / input guards ==");
{
  const { fetchImpl } = spy(() => { throw new Error("socket hangup"); });
  const r = await generateChatCompletion({ messages: MSGS }, { apiKey: KEY, fetchImpl });
  check("network throw -> network_error retryable", !r.ok && r.reason === "network_error" && r.retryable === true);
}
{
  const timeoutErr = new Error("aborted"); timeoutErr.name = "TimeoutError";
  const { fetchImpl } = spy(() => { throw timeoutErr; });
  const r = await generateChatCompletion({ messages: MSGS }, { apiKey: KEY, fetchImpl, timeoutMs: 50 });
  check("TimeoutError -> timeout retryable", !r.ok && r.reason === "timeout" && r.retryable === true);
}
{
  const r1 = await generateChatCompletion({ messages: MSGS }, { apiKey: "", fetchImpl: async () => jsonRes(okBody) });
  check("empty apiKey -> invalid_key, no fetch", !r1.ok && r1.reason === "invalid_key");
  const r2 = await generateChatCompletion({ messages: [] }, { apiKey: KEY, fetchImpl: async () => jsonRes(okBody) });
  check("empty messages -> bad_request", !r2.ok && r2.reason === "bad_request");
}
{
  // Secret must never appear in error messages
  const { fetchImpl } = spy(() => jsonRes({ error: { code: 401, message: `bad key ${KEY}` } }, 401));
  const r = await generateChatCompletion({ messages: MSGS }, { apiKey: KEY, fetchImpl });
  check("error message never leaks api key", !r.ok && !r.message.includes(KEY));
}

console.log("\n== env.server.ts OPENROUTER_* ==");
{
  // Required vars must be present for getServerEnv to parse.
  process.env.SUPABASE_SERVICE_ROLE_KEY = "x";
  process.env.META_APP_SECRET = "x";
  process.env.META_WEBHOOK_VERIFY_TOKEN = "x";
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_MODEL;
  delete process.env.OPENROUTER_FALLBACK_MODEL;
  const e1 = getServerEnv();
  check("unset OPENROUTER_* -> undefined (AI unconfigured)", e1.OPENROUTER_API_KEY === undefined && e1.OPENROUTER_MODEL === undefined);

  process.env.OPENROUTER_API_KEY = "";
  const e2 = getServerEnv();
  check("empty-string key normalized to undefined", e2.OPENROUTER_API_KEY === undefined);

  process.env.OPENROUTER_API_KEY = KEY;
  process.env.OPENROUTER_MODEL = "test/model";
  process.env.OPENROUTER_FALLBACK_MODEL = "test/fallback";
  const e3 = getServerEnv();
  check("valid values pass through", e3.OPENROUTER_API_KEY === KEY && e3.OPENROUTER_MODEL === "test/model" && e3.OPENROUTER_FALLBACK_MODEL === "test/fallback");
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_MODEL;
  delete process.env.OPENROUTER_FALLBACK_MODEL;
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
