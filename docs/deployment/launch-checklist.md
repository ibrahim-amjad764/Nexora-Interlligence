# Production Launch Checklist & Go-Live Gates (Phase 8 M8)

Master gate document. **Do not launch until every MUST-PASS item is checked.**
Open audit items (F-13, F-15) are tracked separately — decide explicitly whether
they block launch or ship as fast-follows.

---

## Gate 1 — Code & CI (MUST-PASS, all local/CI)

- [ ] `git status` clean; all Phase 8 work committed and pushed to `main`
- [ ] `npm run lint` — 0 errors
- [ ] `npm run typecheck` — clean
- [ ] `npm run build` — standalone output OK
- [ ] `npm run build:worker` — `dist-worker/ai-worker.mjs` produced
- [ ] Node suites green: `test-health` 11/11, `test-ai-worker` 41/41,
      `test-webhook-body` 15/15, + all other `test-*.mjs`
- [ ] CI workflow green on `main` (`.github/workflows/ci.yml`): quality + docker jobs
- [ ] GHCR image published: `ghcr.io/<owner>/nexora-app:sha-<commit>` + `:latest`
- [ ] Manual migration review: `npx supabase migration list --linked` matches repo;
      **no pending migrations applied automatically**

## Gate 2 — Infrastructure, DNS, TLS & Secrets (MUST-PASS)

- [ ] VPS provisioned per `vps-setup.md` §1 (live stock verified day-of;
      ≥2 vCPU / 4 GB RAM; EU region aligned with Supabase)
- [ ] Ubuntu 24.04 hardened: `deploy` user, SSH key-only, root/password login off,
      UFW = 22/80/443 only, fail2ban, unattended-upgrades
- [ ] `.env.production` at `/opt/nexora/.env.production`:
      `chmod 600`, `chown deploy:deploy`, all vars from
      `.env.production.example` filled with real values
- [ ] `OPS_HEALTH_TOKEN` generated (`openssl rand -hex 32`), stored in password manager
- [ ] `ALERT_WEBHOOK_URL` configured (ntfy.sh topic or equivalent)
- [ ] Caddy running with real domain in `Caddyfile` (replace `nexora.example.com`);
      TLS auto-issued; `https://<domain>/api/health` → `{"status":"ok"}`
- [ ] No secrets in git history or repo (`git log -p | grep -i secret` spot-check,
      `.env*` gitignored)
- [ ] Supabase project on **Pro** plan (daily backups; not free-tier pause risk)
- [ ] DNS A-record → VPS IP, TTL ≤300s before cutover

## Gate 3 — Deploy & Live Verification (MUST-PASS)

- [ ] First deploy via CI or manual `docker compose pull && up -d` with `IMAGE_TAG`
- [ ] `bash scripts/verify-deploy.sh https://<domain>` → ALL CHECKS PASSED
- [ ] `bash scripts/smoke-live.sh` (no SMOKE_LIVE) → local checks pass on domain
- [ ] `SMOKE_LIVE=1` smoke with controlled credentials → all PASS
      (see `live-smoke-tests.md`)
- [ ] Meta webhook callback verified in App Dashboard (challenge + signed POST)
- [ ] Test-number inbound → AI reply received; `ai_jobs` processed;
      delivery/read statuses updating
- [ ] Worker recovery drill: `docker compose stop worker` → ops health stale →
      `start worker` → recovers, queued jobs drain
- [ ] `scripts/ops-check.sh` cron installed; alert webhook test fires once
- [ ] `scripts/backup-db.sh` run once manually → file confirmed in remote bucket
- [ ] Offsite backup of `.env.production` + Caddyfile to password manager/vault

## Gate 4 — Open Audit Items (DECIDE: block or fast-follow)

| Item | Status | Launch criteria |
|---|---|---|
| **F-13** Product context in AI | ✅ Implemented — `ai_job_products` RPC + `<business_products>` prompt block (bounded 50, data-not-instructions) | Verify in Gate 3 live smoke (ask about a catalog item) |
| **F-15** Per-business AI spend limits | ✅ Implemented — `business_settings.ai_monthly_spend_cap_usd` + `ai_job_budget_check` gate in worker + Settings UI | Set caps for tenants; monitor `ai_budget_exceeded` log events |
| F-28 Observability | ✅ M5 done | — |
| F-10/F-32 Live smoke | ✅ M7 runbook+script | Execute Gate 3 |
| F-36/F-37 | covered by M4/M5 worker+ops health | Verify in Gate 3 drills |

## Post-Launch Watchlist

**First hour:**
- [ ] `docker compose ps` — app `healthy`, worker `Up` (not restarting)
- [ ] `docker compose logs worker --tail 50` — JSON `job_outcome` events, no `fatal`
- [ ] `curl /api/ops/health` (bearer) — `stale:false`, queue counts sane
- [ ] Send test WhatsApp message end-to-end
- [ ] Check `ALERT_WEBHOOK_URL` received no false alerts

**First 24h:**
- [ ] Queue depth (`queued`/`processing` in ops health) returns to ~0
- [ ] `failed` job count stable; investigate any non-zero
- [ ] Worker heartbeat `beat_at` advancing (~5s cadence)
- [ ] Disk usage <70%, memory <80% on VPS
- [ ] Backup cron ran (`/var/log/nexora-backup.log`)

**Rollback triggers:** app health fails >5min unrecovered · worker crash-looping ·
failed jobs accumulating · any secret/PII leak suspected → redeploy previous
`sha-<commit>` image (deploy.yml auto-rollback or manual `IMAGE_TAG=` override).

## Go / No-Go

**GO** requires: Gates 1–3 fully checked + explicit written decision on F-13/F-15.
**NO-GO** if: any MUST-PASS fails, secrets unrotated after any exposure, or
Supabase still on free tier for production traffic.
