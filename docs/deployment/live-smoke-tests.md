# Live Integration Smoke Tests (Phase 8 M7 / F-10 / F-32)

Safe, repeatable verification of the Meta WhatsApp Cloud API and OpenRouter
integration paths. **Nothing here sends messages to real customers.**

## What runs where

| Check | Local / CI | Live (needs credentials) |
|---|---|---|
| Unit/regression suites (webhook signature, send classification, AI worker, prompt, health) | ✅ `node test-*.mjs` | — |
| `/api/health`, `/api/ops/health` auth & shape | ✅ against `next dev` or deployed URL | ✅ same |
| Webhook GET challenge + bad-token rejection | ✅ deployed URL + verify token | ✅ |
| Webhook POST invalid-signature → 401 | ✅ any URL | ✅ |
| OpenRouter 1-token completion + usage capture | ❌ | ✅ `OPENROUTER_API_KEY` |
| Signed inbound message → ingest → enqueue → worker → AI reply → outbound send | ❌ (needs real Meta delivery) | ✅ manual, see below |
| Delivery/read status updates | ❌ | ✅ observed in dashboard after real send |

## Running the script

```bash
# Local/deployed checks only — NO external calls:
bash scripts/smoke-live.sh                       # BASE_URL defaults to localhost:3000
BASE_URL=https://nexora.example.com bash scripts/smoke-live.sh

# Full live smoke (controlled credentials only):
SMOKE_LIVE=1 BASE_URL=https://nexora.example.com \
  OPS_HEALTH_TOKEN=<token> \
  META_WEBHOOK_VERIFY_TOKEN=<token> \
  OPENROUTER_API_KEY=<key> \
  bash scripts/smoke-live.sh
```

The script **refuses to make external calls** unless `SMOKE_LIVE=1`.
It never prints secret values and never sends WhatsApp messages.

## Manual live checklist (requires Meta test number)

Pre-reqs: app deployed, `OPS_HEALTH_TOKEN` set, a **Meta test phone number**
(never a real customer), OpenRouter key configured, worker container running.

1. **Webhook verify:** Meta App Dashboard → WhatsApp → Configuration → verify
   callback URL + verify token → expect "Verified". (Or run smoke script.)
2. **Inbound message:** send "Hi" from the test phone to the WABA test number.
   - Expect: message appears in Dashboard → Conversations; `ai_jobs` row →
     `generated` → `sent`; reply arrives on test phone.
   - Check worker logs: `docker compose logs worker` → JSON `job_outcome` events.
3. **Idempotency:** Meta retries webhook on non-200 — replay is safe
   (`ingest_whatsapp_message` dedupes on wamid; `enqueue_ai_job` unique).
4. **Status updates:** reply shows sent→delivered→read in `whatsapp_messages`.
5. **Handoff:** set conversation to human takeover in dashboard → next inbound
   gets no AI reply; resume → AI replies again.
6. **Ops health:** `curl -H "Authorization: Bearer $OPS_HEALTH_TOKEN" \
   https://<domain>/api/ops/health` → `status:"ok"`, `worker.stale:false`.
7. **Failure path:** temporarily stop worker (`docker compose stop worker`)
   → ops health goes stale/degraded → `docker compose start worker` →
   recovers; queued jobs process after restart.

## What is NOT covered live (by design)

- Real customer messaging — prohibited; use Meta test numbers only.
- Load/soak testing — out of scope; queue semantics tested in unit suites.
