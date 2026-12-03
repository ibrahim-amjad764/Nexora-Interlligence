#!/usr/bin/env bash
# Live integration smoke test (Phase 8 M7 / F-10 / F-32).
# SAFE BY DEFAULT: performs NO external calls unless SMOKE_LIVE=1 is set AND
# the required credentials are present in the environment. Never prints
# secrets. Never sends WhatsApp messages — outbound send is verified only
# via unit tests (test-whatsapp-send.mjs) and manual dashboard reply.
#
# Required env:
#   SMOKE_LIVE=1               explicit opt-in
#   BASE_URL                   deployed app URL (e.g. https://nexora.example.com)
# Optional env:
#   OPS_HEALTH_TOKEN           bearer for /api/ops/health
#   META_WEBHOOK_VERIFY_TOKEN  for the GET challenge check (expected 200 + echo)
#   OPENROUTER_API_KEY         for a 1-token completion ping
#   OPENROUTER_MODEL           default: openai/gpt-4o-mini
#
# Usage:  SMOKE_LIVE=1 BASE_URL=... OPS_HEALTH_TOKEN=... bash scripts/smoke-live.sh
set -euo pipefail

FAILED=0
ok()   { echo "PASS  $*"; }
bad()  { echo "FAIL  $*"; FAILED=1; }
info() { echo "INFO  $*"; }

if [ "${SMOKE_LIVE:-}" != "1" ]; then
  echo "SMOKE_LIVE not set — running LOCAL-ONLY checks (no external calls)."
  echo "Set SMOKE_LIVE=1 + credentials env to run live checks."
fi

BASE="${BASE_URL:-http://127.0.0.1:3000}"

# --- Always-safe checks (local or deployed) ---
echo "== health endpoints =="
code=$(curl -s -o /dev/null -w "%{http_code}" -m 10 "$BASE/api/health" )
[ "$code" = "200" ] && ok "/api/health 200" || bad "/api/health -> $code"

code=$(curl -s -o /dev/null -w "%{http_code}" -m 10 "$BASE/api/ops/health" )
[ "$code" = "401" ] && ok "/api/ops/health rejects unauthenticated (401)" || bad "/api/ops/health unauth -> $code (expected 401)"

if [ -n "${OPS_HEALTH_TOKEN:-}" ]; then
  body=$(curl -fsS -m 10 -H "Authorization: Bearer $OPS_HEALTH_TOKEN" "$BASE/api/ops/health" || echo "")
  if [ -n "$body" ]; then
    echo "$body" | grep -q '"worker"' && ok "ops health shape (worker key present)" || bad "ops health missing worker key"
    echo "$body" | grep -qE '"(wa_id|access_token|body)"' && bad "ops health leaks sensitive field" || ok "ops health exposes no sensitive fields"
  else
    bad "ops health bearer request failed"
  fi
fi

if [ "${SMOKE_LIVE:-}" != "1" ]; then
  echo "== live checks skipped (SMOKE_LIVE!=1) =="
  [ "$FAILED" -eq 0 ] && echo "LOCAL CHECKS PASSED" || echo "LOCAL CHECKS FAILED"
  exit "$FAILED"
fi

# --- Live checks (external calls) ---
echo "== live: Meta webhook verify challenge =="
if [ -n "${META_WEBHOOK_VERIFY_TOKEN:-}" ]; then
  resp=$(curl -fsS -m 10 \
    "$BASE/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=$META_WEBHOOK_VERIFY_TOKEN&hub.challenge=smoke123" || echo "")
  [ "$resp" = "smoke123" ] && ok "webhook challenge echoed" || bad "webhook challenge -> '$resp'"
  # wrong token must be rejected
  code=$(curl -s -o /dev/null -w "%{http_code}" -m 10 \
    "$BASE/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=x" )
  [ "$code" != "200" ] && ok "webhook rejects bad verify_token ($code)" || bad "webhook accepted bad verify_token"
else
  info "META_WEBHOOK_VERIFY_TOKEN unset — webhook checks skipped"
fi

echo "== live: OpenRouter minimal completion =="
if [ -n "${OPENROUTER_API_KEY:-}" ]; then
  model="${OPENROUTER_MODEL:-openai/gpt-4o-mini}"
  resp=$(curl -fsS -m 30 https://openrouter.ai/api/v1/chat/completions \
    -H "Authorization: Bearer $OPENROUTER_API_KEY" \
    -H "Content-Type: application/json" \
    -d "{\"model\":\"$model\",\"messages\":[{\"role\":\"user\",\"content\":\"ping\"}],\"max_tokens\":1}" || echo "")
  if echo "$resp" | grep -q '"choices"'; then
    ok "openrouter completion ($model)"
    echo "$resp" | grep -q '"usage"' && ok "usage block present" || info "no usage block"
  else
    bad "openrouter completion failed: $(echo "$resp" | head -c 200)"
  fi
else
  info "OPENROUTER_API_KEY unset — openrouter check skipped"
fi

echo "== live: signed webhook POST (synthetic, invalid sig must 401) =="
code=$(curl -s -o /dev/null -w "%{http_code}" -m 10 -X POST "$BASE/api/webhooks/whatsapp" \
  -H "Content-Type: application/json" -H "X-Hub-Signature-256: sha256=deadbeef" \
  -d '{}' )
[ "$code" = "401" ] && ok "invalid signature rejected (401)" || bad "invalid signature -> $code (expected 401)"

[ "$FAILED" -eq 0 ] && echo "SMOKE TESTS PASSED" || echo "SMOKE TESTS FAILED"
exit "$FAILED"
