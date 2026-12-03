# NEXORA — VPS Production Setup Runbook

Single low-cost Linux VPS + managed Supabase. App + worker in Docker containers behind Caddy HTTPS.

## 0. Provider & purchase-time stock check

Hetzner CX23 (2 vCPU / 4 GB / 40 GB NVMe, ~€5.49 + €0.50 IPv4) is the price/perf leader but **stock flickers** — check live console on purchase day; EU locations FSN1/NBG1/HEL1 only. Trackers: hetzner.thegoated.dev radar.

Fallbacks (verify specs/stock at purchase):
- **Netcup VPS 1000 G11** — ~€4–5, 4–8 GB, in stock, DE only
- **Contabo Cloud VPS** — ~€4.5–6, verify current plan specs
- **OVHcloud VPS** — ~€4–5, EU/CA

Minimum: 2 vCPU / 4 GB / 40 GB NVMe. Preferred: 8 GB RAM. Region: EU (aligns with Supabase-EU + Meta/OpenRouter latency).

## 1. Bootstrap (Ubuntu 24.04 LTS)

```bash
adduser deploy && usermod -aG sudo deploy
# add deploy's SSH pubkey to /home/deploy/.ssh/authorized_keys (chmod 700/.ssh, 600/authorized_keys)
```

Harden SSH (`/etc/ssh/sshd_config`):
```
PasswordAuthentication no
PermitRootLogin no
```
`systemctl restart ssh` — verify a second session before closing the first.

Firewall + tools:
```bash
ufw allow 22,80,443/tcp && ufw enable
apt update && apt install -y docker.io docker-compose-v2 caddy fail2ban unattended-upgrades
usermod -aG docker deploy   # NOTE: docker group = root-equivalent; deploy user is the only sudoer besides root
```

Enable auto security updates; reboot once.

## 2. App deployment

```bash
sudo mkdir -p /opt/nexora && sudo chown deploy:deploy /opt/nexora
cd /opt/nexora
git clone <repo-url> .          # use a read-only deploy key
cp .env.production.example .env.production
nano .env.production            # fill real values (see template)
chmod 600 .env.production && chown deploy:deploy .env.production
```

Caddy: edit `/etc/caddy/Caddyfile` (repo `Caddyfile` is the template — replace domain), `systemctl reload caddy`.

Build & start:
```bash
docker compose up -d --build    # first build takes several minutes on 2 vCPU
docker compose ps               # app: healthy; worker: running
docker compose logs -f worker   # confirm queue polling / clean start
```

Verify:
```bash
bash scripts/verify-deploy.sh https://nexora.example.com
# or locally on VPS: bash scripts/verify-deploy.sh http://127.0.0.1:3000
```

## 3. Health & monitoring wiring

- Public uptime monitor → `https://<domain>/api/health` (app liveness).
- Ops monitor → `https://<domain>/api/ops/health` with `Authorization: Bearer $OPS_HEALTH_TOKEN` (worker heartbeat staleness >90s → 503; queue failed>0 → 503).

## 4. Deploy / rollback (CI/CD — Milestone 3)

CI (`ci.yml`) runs quality gates on PR/push, builds the image on GitHub Actions, and pushes `ghcr.io/<owner>/nexora-app:sha-<commit>` + `:latest`. Deploy (`deploy.yml`) SSHes to the VPS, pulls the immutable tag, and runs `docker compose up -d`; on verification failure it rolls back to the previous image tag automatically.

Manual deploy (without CI):
```bash
cd /opt/nexora
docker login ghcr.io -u <user> -p <PAT-with-read:packages>
docker compose --env-file .env.production pull
docker compose --env-file .env.production up -d
bash scripts/verify-deploy.sh https://nexora.example.com
```

Rollback: redeploy previous `sha-<commit>` tag, or `git checkout <previous-sha>` for source builds. Schema is forward-only — never reverse migrations; fix forward with a new migration.

Required VPS secrets (GitHub repo → Settings → Secrets): `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, and `.env.production` on the VPS containing `GHCR_OWNER=<github-username>` + `IMAGE_TAG` is set by CI.

## 5. Recovery

- **VPS loss:** new VPS → repeat §1–2 → restore `.env.production` from password-manager backup → `docker compose up -d`.
- **DB:** Supabase Pro daily backups; restore via dashboard or `supabase db dump` pre-migration snapshots stored off-VPS.
- Worker state is fully in Postgres — redeploying the worker container loses nothing.

## 6. Migration procedure (production)

1. `npx supabase migration list --linked` — verify remote state.
2. Backup: `npx supabase db dump --linked -f backup-$(date +%F).sql`.
3. Manual approval → `npx supabase db push --linked`.
4. Verify `migration list` clean + smoke `/api/health` + `/api/ops/health`.
5. Never `db reset`/`repair` on prod; never auto-migrate in CI.

## 7. Observability & Alerting (Phase 8 M5 / F-28)

**Structured logs:** app + worker emit single-line JSON (`ts`, `level`, `service`, `event`, safe fields) via `src/lib/log.ts`. Docker `json-file` driver rotates at 10MB × 3 files per service (see `docker-compose.yml`). Never log secrets, tokens, `wa_id`s, or message bodies — the logger takes only sanitized fields.

**Health endpoints:**
- `GET /api/health` — public liveness (`{"status":"ok"}`), for uptime monitors.
- `GET /api/ops/health` — protected (Bearer `OPS_HEALTH_TOKEN` or owner/admin session); reports worker heartbeat staleness (90s), queue counts, Supabase reachability; 503 when degraded.

**Alerting:** `scripts/ops-check.sh` runs on the VPS via cron (every 5 min):
```cron
*/5 * * * * cd /opt/nexora && ALERT_WEBHOOK_URL=<ntfy-topic-or-webhook> OPS_HEALTH_TOKEN=<token> bash scripts/ops-check.sh https://nexora.example.com >> /var/log/nexora-ops.log 2>&1
```
It checks `/api/health` (app down), `/api/ops/health` (worker stale / degraded / unreachable), and host disk ≥85% / memory ≥90%. Failures POST a sanitized JSON alert to `ALERT_WEBHOOK_URL` (ntfy.sh, Slack-compatible, or any JSON receiver). For external uptime, point UptimeRobot/BetterStack at `/api/health` (public) and `/api/ops/health` (keyword/heartbeat monitors need the bearer token — use a header-based monitor or the cron script instead).

**Worker supervision (M4):** heartbeat upsert each loop tick (~5s); 5 consecutive failures → exit 1 → Compose restart; SIGTERM finishes in-flight job with 25s bound; `requeue_stale_ai_jobs` sweep every 60s recovers stuck jobs.

## 8. Backup & Disaster Recovery (Phase 8 M6)

### Backup layers

| Layer | What | Frequency | Location |
|---|---|---|---|
| Supabase managed backups | Full Postgres (Pro plan daily; PITR optional) | daily | Supabase infra (off-VPS) |
| Logical dumps | `scripts/backup-db.sh` → encrypted `pg_dump` | daily cron + **pre-migration** | Off-VPS object storage via `rclone` (`BACKUP_REMOTE`) |
| Config/secrets | `.env.production`, `Caddyfile`, compose files | on change | Password manager / encrypted vault — **never Git** |
| Code/migrations | git repo | every commit | GitHub |

### Scheduled backup (VPS cron)

```cron
17 3 * * * cd /opt/nexora && DATABASE_URL=<session-pooler-url> BACKUP_PASSPHRASE=<vault> BACKUP_REMOTE=b2:nexora-backups bash scripts/backup-db.sh >> /var/log/nexora-backup.log 2>&1
```

Env vars live in `/etc/nexora-backup.env` (root-only, `chmod 600`) sourced by cron — do NOT put `DATABASE_URL`/`BACKUP_PASSPHRASE` in `.env.production` used by app containers. `BACKUP_REMOTE` needs `rclone` configured once (`rclone config` → B2/S3/Backblaze; use an app-key scoped to the backup bucket only).

### Pre-migration backup (MANDATORY before `supabase db push`)

```bash
cd /opt/nexora
DATABASE_URL=<url> BACKUP_PASSPHRASE=<vault> BACKUP_REMOTE=b2:nexora-backups bash scripts/backup-db.sh
# verify the file exists remotely: rclone ls b2:nexora-backups | tail -3
npx supabase db push --linked    # manual, after approval — never in CI
```

### Restore verification (do this quarterly — never first time during an incident)

1. Pick newest remote dump: `rclone copy b2:nexora-backups/nexora-db-<stamp>.sql.enc ~/restore/`
2. Decrypt: `openssl enc -d -aes-256-cbc -pbkdf2 -in file.enc -out file.sql -pass env:BACKUP_PASSPHRASE`
3. Restore into a **throwaway** local Supabase: `npx supabase start` (fresh local DB) → `psql "$LOCAL_DB_URL" -f file.sql` → run `npx supabase test db supabase/tests/database/*.sql` → verify row counts on key tables (`businesses`, `whatsapp_connections`, `ai_jobs`).
4. Delete the throwaway DB. **Never restore a backup over production without explicit approval.**

### VPS loss / replacement runbook

1. Provision new VPS per §1–2 (same provider/region preferred).
2. Install Docker + Caddy; clone repo at the last-known-good commit.
3. Restore `/opt/nexora/.env.production` from the password-manager backup (`chmod 600 chown deploy:deploy`).
4. `docker login ghcr.io` (deploy PAT) → `IMAGE_TAG=<last-good-sha> docker compose --env-file .env.production up -d` → `bash scripts/verify-deploy.sh`.
5. Point DNS A-record to new IP (TTL should be low, e.g. 300s, beforehand).
6. **DB needs no restore** — Supabase is managed and independent of the VPS. Only if Supabase itself is lost: restore latest dump per "Restore verification" into a new Supabase project, then update `NEXT_PUBLIC_SUPABASE_URL`/keys in `.env.production`.

### RTO / RPO

- **RPO:** ≤24h for logical dumps (daily cron); ≤24h for Supabase managed backups. Tighten by running `backup-db.sh` before any risky operation.
- **RTO:** VPS replacement ~1–2h (mostly DNS propagation + image pull); full Supabase restore adds ~1h depending on dump size.
- Single-VPS trade-off accepted: worst case = VPS+Supabase-region simultaneous loss → rebuild from GitHub + offsite dumps.
