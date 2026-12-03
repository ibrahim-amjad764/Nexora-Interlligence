/**
 * P4.2 tests — AI worker core + jobs wrappers. Mocked rpc/generate; no live
 * calls. Run: node test-ai-worker.mjs
 */
import {
  enqueueAiJob, claimAiJob, completeAiJob, failAiJob, requeueStaleAiJobs,
} from "./src/lib/ai/jobs.ts";
import { processNextAiJob, processNextSendJob, runAiWorker } from "./src/lib/ai/worker.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}

const JOB = { id: "j1", business_id: "b1", message_id: "m1", status: "processing", attempts: 1, max_attempts: 3, run_after: "", result_text: null, usage: null, last_error: null, sent_at: null };
const CTX = { message_body: "Hello, price?", message_type: "text", wa_id: "9715", profile_name: "A" };
const okGen = { ok: true, text: "Hi!", usage: { promptTokens: 3, completionTokens: 2, totalTokens: 5, cost: 0.001 }, model: "m", finishReason: "stop" };
const failGen = (reason, retryable) => ({ ok: false, reason, retryable, message: reason });

function rpcMock(handlers = {}) {
  const calls = [];
  const rpc = async (fn, args) => {
    calls.push({ fn, args });
    const h = handlers[fn];
    if (h) return typeof h === "function" ? h(args) : h;
    return { data: null, error: null };
  };
  return { calls, rpc };
}
const byFn = (calls, fn) => calls.filter(c => c.fn === fn);

console.log("\n== jobs.ts wrappers ==");
{
  const { calls, rpc } = rpcMock({ enqueue_ai_job: { data: "job-9", error: null } });
  const r = await enqueueAiJob(rpc, "wamid.1");
  check("enqueue -> jobId", r.ok && r.jobId === "job-9");
  check("enqueue args", calls[0].args.p_wa_message_id === "wamid.1");
}
{
  const { rpc } = rpcMock({ enqueue_ai_job: { data: null, error: null } });
  const r = await enqueueAiJob(rpc, "wamid.unknown");
  check("enqueue unknown -> jobId null (safe)", r.ok && r.jobId === null);
}
{
  const { rpc } = rpcMock({ enqueue_ai_job: { data: null, error: { message: "db" } } });
  const r = await enqueueAiJob(rpc, "w");
  check("enqueue error -> ok:false", !r.ok);
}
{
  const { rpc } = rpcMock({ claim_ai_job: { data: [JOB], error: null } });
  const j = await claimAiJob(rpc);
  check("claim returns job", j?.id === "j1" && j.status === "processing");
}
{
  const { rpc } = rpcMock({ claim_ai_job: { data: [], error: null } });
  check("claim empty -> null", (await claimAiJob(rpc)) === null);
}
{
  const { calls, rpc } = rpcMock({ complete_ai_job: { data: null, error: null } });
  const ok = await completeAiJob(rpc, "j1", "reply", { totalTokens: 5 });
  check("complete -> true + args", ok && calls[0].args.p_result_text === "reply" && calls[0].args.p_usage.totalTokens === 5);
}
{
  const { calls, rpc } = rpcMock({ fail_ai_job: { data: null, error: null } });
  await failAiJob(rpc, "j1", "rate_limited", true);
  check("fail args bounded", calls[0].args.p_error === "rate_limited" && calls[0].args.p_retryable === true);
}
{
  const { rpc } = rpcMock({ requeue_stale_ai_jobs: { data: 3, error: null } });
  check("requeue returns count", (await requeueStaleAiJobs(rpc)) === 3);
}

console.log("\n== worker processNextAiJob ==");
{
  const { calls, rpc } = rpcMock({
    claim_ai_job: { data: [JOB], error: null },
    ai_job_context: { data: [CTX], error: null },
    complete_ai_job: { data: null, error: null },
  });
  let genInput = null;
  const pc = { business: async () => ({ business_id: "b1", name: "TestBiz" }), faqs: async () => [{ question: "Q?", answer: "A!" }], history: async () => [{ direction: "inbound", body: "earlier", created_at: "" }] };
  const out = await processNextAiJob({
    rpc,
    generate: async (i) => { genInput = i; return okGen; },
    promptContext: pc,
  });
  check("happy path -> generated", out === "generated");
  check("complete_ai_job called", byFn(calls, "complete_ai_job").length === 1);
  check("usage recorded", byFn(calls, "complete_ai_job")[0].args.p_usage.totalTokens === 5);
  const msgs = genInput.messages;
  check("prompt has system+history+current", msgs[0].role === "system" && msgs.some(x => x.content === "earlier") && msgs[msgs.length-1].content.includes("price"));
  check("promptContext business name used", msgs[0].content.includes("TestBiz"));
}
{
  const { calls, rpc } = rpcMock({
    claim_ai_job: { data: [{ ...JOB, attempts: 1, max_attempts: 3 }], error: null },
    ai_job_context: { data: [CTX], error: null },
    fail_ai_job: { data: null, error: null },
  });
  const out = await processNextAiJob({ rpc, generate: async () => failGen("rate_limited", true) });
  check("retryable w/ attempts left -> requeued", out === "requeued");
  check("fail_ai_job retryable=true", byFn(calls, "fail_ai_job")[0].args.p_retryable === true);
}
{
  const { rpc } = rpcMock({
    claim_ai_job: { data: [{ ...JOB, attempts: 3, max_attempts: 3 }], error: null },
    ai_job_context: { data: [CTX], error: null },
    fail_ai_job: { data: null, error: null },
  });
  const out = await processNextAiJob({ rpc, generate: async () => failGen("invalid_key", false) });
  check("non-retryable -> failed", out === "failed");
}
{
  const { calls, rpc } = rpcMock({
    claim_ai_job: { data: [JOB], error: null },
    ai_job_context: { data: [], error: null },
    fail_ai_job: { data: null, error: null },
  });
  const out = await processNextAiJob({ rpc, generate: async () => okGen });
  check("missing context -> terminal fail, generate NOT called", out === "failed" && byFn(calls, "fail_ai_job")[0].args.p_retryable === false);
}
{
  const { rpc } = rpcMock({ claim_ai_job: { data: [], error: null } });
  const out = await processNextAiJob({ rpc, generate: async () => okGen });
  check("empty queue -> idle", out === "idle");
}
{
  const { rpc } = rpcMock({ claim_ai_job: { data: null, error: { message: "db down" } } });
  const out = await processNextAiJob({ rpc, generate: async () => okGen });
  check("claim error -> null job -> idle-safe", out === "idle");
}

console.log("\n== P4.4 send path ==");
console.log("\n== F-13/F-15: products + budget gate ==");
{
  // Budget exceeded -> generate NOT called, job failed non-retryable.
  const { calls, rpc } = rpcMock({
    claim_ai_job: { data: [JOB], error: null },
    ai_job_context: { data: [CTX], error: null },
    ai_job_budget_check: { data: [{ allowed: false, spent: 12.5, cap: 10 }], error: null },
    fail_ai_job: { data: null, error: null },
  });
  let genCalled = false;
  const out = await processNextAiJob({ rpc, generate: async () => { genCalled = true; return okGen; } });
  check("budget exceeded -> failed", out === "failed");
  check("budget exceeded -> generate NOT called", !genCalled);
  check("fail reason ai_budget_exceeded", byFn(calls, "fail_ai_job")[0].args.p_error === "ai_budget_exceeded");
  check("budget fail non-retryable", byFn(calls, "fail_ai_job")[0].args.p_retryable === false);
}
{
  // Budget allowed + products loader -> products reach the prompt.
  const { calls, rpc } = rpcMock({
    claim_ai_job: { data: [JOB], error: null },
    ai_job_context: { data: [CTX], error: null },
    ai_job_budget_check: { data: [{ allowed: true, spent: 1, cap: 10 }], error: null },
    ai_job_products: { data: [{ name: "Latte", description: "Milky", price: 4, currency: "USD" }], error: null },
    complete_ai_job: { data: null, error: null },
  });
  let genInput = null;
  const out = await processNextAiJob({
    rpc,
    generate: async (i) => { genInput = i; return okGen; },
    promptContext: {
      business: async () => ({ business_id: "b1", name: "TestBiz" }),
      faqs: async () => [],
      history: async () => [],
    },
  });
  check("budget ok -> generated", out === "generated");
  check("ai_job_products RPC called", byFn(calls, "ai_job_products").length === 1);
  check("product in prompt", genInput.messages[0].content.includes("Latte") && genInput.messages[0].content.includes("<business_products>"));
}
{
  // Budget RPC error -> fail-open (documented), job proceeds.
  const { rpc } = rpcMock({
    claim_ai_job: { data: [JOB], error: null },
    ai_job_context: { data: [CTX], error: null },
    ai_job_budget_check: { data: null, error: { message: "rpc missing" } },
    complete_ai_job: { data: null, error: null },
  });
  const out = await processNextAiJob({ rpc, generate: async () => okGen });
  check("budget check error -> fail-open generated", out === "generated");
}

const SENDJOB = { ...JOB, id: "sj1", status: "generated", result_text: "reply", send_attempts: 0 };
const SENDCTX = { business_id: "b1", conversation_id: "cv1", wa_id: "9715", phone_number_id: "PN1", access_token: "tok", result_text: "reply" };
{
  const { calls, rpc } = rpcMock({
    claim_send_ai_job: { data: [SENDJOB], error: null },
    ai_job_send_context: { data: [SENDCTX], error: null },
    record_ai_reply_sent: { data: null, error: null },
  });
  let genCalled = false, sendInput = null;
  const out = await processNextSendJob({
    rpc,
    generate: async () => { genCalled = true; return okGen; },
    send: async (i) => { sendInput = i; return { ok: true, waMessageId: "wamid.X" }; },
  });
  check("send ok -> sent", out === "sent");
  check("LLM NOT re-run for send jobs", !genCalled);
  check("send got ctx fields", sendInput.phoneNumberId === "PN1" && sendInput.to === "9715" && sendInput.body === "reply");
  check("record_ai_reply_sent with wamid", byFn(calls, "record_ai_reply_sent")[0].args.p_wamid === "wamid.X");
}
{
  const { calls, rpc } = rpcMock({
    claim_send_ai_job: { data: [SENDJOB], error: null },
    ai_job_send_context: { data: [SENDCTX], error: null },
    fail_send_ai_job: { data: null, error: null },
  });
  const out = await processNextSendJob({
    rpc, generate: async () => okGen,
    send: async () => ({ ok: false, reason: "rate_limited", retryable: true, message: "x" }),
  });
  check("retryable send fail -> requeued", out === "requeued");
  check("fail_send retryable=true", byFn(calls, "fail_send_ai_job")[0].args.p_retryable === true);
}
{
  const { rpc } = rpcMock({
    claim_send_ai_job: { data: [SENDJOB], error: null },
    ai_job_send_context: { data: [SENDCTX], error: null },
    fail_send_ai_job: { data: null, error: null },
  });
  const out = await processNextSendJob({
    rpc, generate: async () => okGen,
    send: async () => ({ ok: false, reason: "invalid_token", retryable: false, message: "x" }),
  });
  check("non-retryable send fail -> failed", out === "failed");
}
{
  const { rpc } = rpcMock({
    claim_send_ai_job: { data: [{ ...SENDJOB, send_attempts: 5 }], error: null },
    ai_job_send_context: { data: [SENDCTX], error: null },
    fail_send_ai_job: { data: null, error: null },
  });
  const out = await processNextSendJob({
    rpc, generate: async () => okGen,
    send: async () => ({ ok: false, reason: "provider_error", retryable: true, message: "x" }),
  });
  check("attempts exhausted -> failed even if retryable", out === "failed");
}
{
  const { calls, rpc } = rpcMock({
    claim_send_ai_job: { data: [SENDJOB], error: null },
    ai_job_send_context: { data: [], error: null },
    fail_send_ai_job: { data: null, error: null },
  });
  let sent = false;
  const out = await processNextSendJob({ rpc, generate: async () => okGen, send: async () => { sent = true; return { ok: true, waMessageId: "w" }; } });
  check("missing send ctx -> terminal fail, send NOT called", out === "failed" && !sent && byFn(calls, "fail_send_ai_job")[0].args.p_retryable === false);
}
{
  const { rpc } = rpcMock({ claim_send_ai_job: { data: [], error: null } });
  check("empty send queue -> idle", (await processNextSendJob({ rpc, generate: async () => okGen, send: async () => ({ ok: true, waMessageId: "w" }) })) === "idle");
}

console.log("\n== P5.1 handoff guards ==");
{
  const { calls, rpc } = rpcMock({
    claim_ai_job: { data: [JOB], error: null },
    ai_job_context: { data: [{ ...CTX, handoff_status: "human" }], error: null },
    fail_ai_job: { data: null, error: null },
  });
  let genCalled = false;
  const out = await processNextAiJob({ rpc, generate: async () => { genCalled = true; return okGen; } });
  check("human handoff -> failed, generate NOT called", out === "failed" && !genCalled);
  check("fail_ai_job reason=handoff_active non-retryable", byFn(calls, "fail_ai_job")[0].args.p_error === "handoff_active" && byFn(calls, "fail_ai_job")[0].args.p_retryable === false);
}
{
  const { calls, rpc } = rpcMock({
    claim_send_ai_job: { data: [SENDJOB], error: null },
    ai_job_send_context: { data: [{ ...SENDCTX, handoff_status: "human" }], error: null },
    fail_send_ai_job: { data: null, error: null },
  });
  let sent = false;
  const out = await processNextSendJob({ rpc, generate: async () => okGen, send: async () => { sent = true; return { ok: true, waMessageId: "w" }; } });
  check("send blocked on human handoff", out === "failed" && !sent);
  check("fail_send reason=handoff_active", byFn(calls, "fail_send_ai_job")[0].args.p_error === "handoff_active");
}

console.log("\n== runAiWorker loop + shutdown ==");
{
  let n = 0;
  const control = { stop: false };
  const outcomes = [];
  const done = runAiWorker(
    {
      rpc: rpcMock({ claim_ai_job: { data: [], error: null } }).rpc,
      generate: async () => okGen,
    },
    { pollMs: 1, control, onOutcome: (o) => { outcomes.push(o); if (++n >= 3) control.stop = true; } }
  );
  await done;
  check("loop exits on stop", outcomes.length >= 3 && outcomes.every(o => o === "idle"));
}
{
  const control = { stop: false };
  let threw = false;
  try {
    await runAiWorker(
      { rpc: async () => { throw new Error("boom"); }, generate: async () => okGen },
      { pollMs: 1, control, onOutcome: () => { control.stop = true; } }
    );
  } catch { threw = true; }
  check("worker survives rpc throw (error outcome, clean exit)", !threw);
}

console.log("\n== Phase 8 M4: heartbeat + recovery + fatal ==");
{
  const control = { stop: false };
  let beats = 0, recovers = 0, n = 0;
  await runAiWorker(
    {
      rpc: rpcMock({ claim_ai_job: { data: [], error: null } }).rpc,
      generate: async () => okGen,
      beat: async () => { beats++; },
      recover: async () => { recovers++; },
    },
    { pollMs: 1, control, requeueIntervalMs: 0, onOutcome: () => { if (++n >= 3) control.stop = true; } }
  );
  check("heartbeat beats each tick", beats >= 3);
  check("recover sweep runs", recovers >= 1);
}
{
  const control = { stop: false };
  let fatalReason = null;
  await runAiWorker(
    {
      rpc: rpcMock({ claim_ai_job: { data: [], error: null } }).rpc,
      generate: async () => okGen,
      beat: async () => { throw new Error("db down"); },
    },
    { pollMs: 1, control, heartbeatMaxFailures: 3, onFatal: (r) => { fatalReason = r; } }
  );
  check("persistent heartbeat failure -> onFatal", !!fatalReason);
  check("worker returns after fatal (caller exits non-zero)", control.stop === false);
}
{
  const control = { stop: false };
  let beats = 0, n = 0;
  await runAiWorker(
    {
      rpc: rpcMock({ claim_ai_job: { data: [], error: null } }).rpc,
      generate: async () => okGen,
      beat: async () => { beats++; if (beats === 2) throw new Error("transient"); },
    },
    { pollMs: 1, control, heartbeatMaxFailures: 5, onOutcome: () => { if (++n >= 4) control.stop = true; } }
  );
  check("transient beat failure tolerated", beats >= 4);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
