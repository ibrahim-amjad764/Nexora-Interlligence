#!/usr/bin/env bash
# Container smoke verification — safe from any working directory.
# Read-only checks; exits non-zero on failure. No secrets printed.
set -euo pipefail

# Resolve repo root from this script's location (scripts/ -> repo root).
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$REPO_ROOT/docker-compose.yml"
BASE="${1:-http://127.0.0.1:3000}"
OPS_TOKEN="${OPS_HEALTH_TOKEN:-}"

echo "== /api/health (public liveness) =="
curl -fsS "$BASE/api/health" && echo

echo "== /api/ops/health (unauthenticated -> expect 401) =="
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/ops/health")
[ "$code" = "401" ] && echo "OK: 401" || { echo "FAIL: got $code"; exit 1; }

echo "== /api/ops/health (bearer) =="
if [ -n "$OPS_TOKEN" ]; then
  curl -fsS -H "Authorization: Bearer $OPS_TOKEN" "$BASE/api/ops/health" && echo
else
  echo "SKIP: OPS_HEALTH_TOKEN not set"
fi

echo "== static assets =="
for p in "/" "/login"; do
  code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE$p")
  echo "$p -> $code"
  [ "$code" = "200" ] || { echo "FAIL: $p"; exit 1; }
done

echo "== worker container =="
if docker compose -f "$COMPOSE_FILE" ps worker --format '{{.Status}}' 2>/dev/null; then
  :
else
  echo "(compose check skipped — run on the VPS)"
fi

echo "ALL CHECKS PASSED"
