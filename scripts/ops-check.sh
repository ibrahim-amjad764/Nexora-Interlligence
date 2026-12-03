#!/usr/bin/env bash
# Ops alert check (Phase 8 M5 / F-28) — cron-friendly, run on the VPS.
# Checks app liveness, worker heartbeat/queue health, and optionally
# disk/memory pressure. On failure POSTs a sanitized JSON alert to
# ALERT_WEBHOOK_URL (e.g. ntfy.sh topic, Slack/Discord webhook, or a
# self-hosted receiver). No secrets are logged or sent.
#
# Usage:  ALERT_WEBHOOK_URL=... OPS_HEALTH_TOKEN=... bash scripts/ops-check.sh [BASE_URL]
# Cron:   */5 * * * * /opt/nexora/scripts/ops-check.sh >> /var/log/nexora-ops.log 2>&1
set -uo pipefail

BASE="${1:-https://nexora.example.com}"
OPS_TOKEN="${OPS_HEALTH_TOKEN:-}"
ALERT_URL="${ALERT_WEBHOOK_URL:-}"
FAILED=0

log() { echo "[$(date -Is)] $*"; }

alert() {
  local msg="$1"
  log "ALERT: $msg"
  if [ -n "$ALERT_URL" ]; then
    curl -fsS -m 10 -X POST "$ALERT_URL" \
      -H 'Content-Type: application/json' \
      -d "{\"service\":\"nexora\",\"level\":\"error\",\"event\":\"ops_alert\",\"detail\":\"$msg\",\"ts\":\"$(date -Is)\"}" \
      >/dev/null 2>&1 || log "WARN: alert webhook POST failed"
  fi
}

# 1. Public liveness — app container serving
code=$(curl -s -o /dev/null -w "%{http_code}" -m 10 "$BASE/api/health" || echo "000")
if [ "$code" != "200" ]; then
  alert "app down: /api/health -> $code"
  FAILED=1
else
  log "OK: /api/health 200"
fi

# 2. Ops health — worker heartbeat, queue, supabase reachability
if [ -n "$OPS_TOKEN" ]; then
  body=$(curl -fsS -m 10 -H "Authorization: Bearer $OPS_TOKEN" "$BASE/api/ops/health" 2>/dev/null || echo "")
  if [ -z "$body" ]; then
    alert "ops health unreachable or unauthorized"
    FAILED=1
  elif echo "$body" | grep -q '"stale":true'; then
    alert "worker heartbeat stale: $body"
    FAILED=1
  elif echo "$body" | grep -q '"status":"degraded"'; then
    alert "ops degraded: $body"
    FAILED=1
  else
    log "OK: ops health $(echo "$body" | head -c 200)"
  fi
else
  log "SKIP: OPS_HEALTH_TOKEN not set — worker/queue checks skipped"
fi

# 3. Host pressure (only meaningful when run on the VPS itself)
if command -v df >/dev/null && [ -d / ]; then
  disk=$(df -P / | awk 'NR==2 {gsub(/%/,"",$5); print $5}')
  if [ "${disk:-0}" -ge 85 ]; then alert "disk usage ${disk}% on /"; FAILED=1; fi
  mem=$(free | awk '/Mem:/ {printf "%d", $3/$2*100}')
  if [ "${mem:-0}" -ge 90 ]; then alert "memory usage ${mem}%"; FAILED=1; fi
fi

[ "$FAILED" -eq 0 ] && log "ALL CHECKS PASSED" || log "CHECKS FAILED"
exit "$FAILED"
