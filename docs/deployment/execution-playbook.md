# Go-Live Execution Playbook (Gates B–E)

Run top-to-bottom. Every step has a verify command — do not proceed past a
failed check. Never paste secrets into chat, tickets, or git.

Prereq: `origin/main` CI green (image `ghcr.io/<owner>/nexora-app:sha-<commit>`
+ `:latest` published). Get `<owner>` = your GitHub username/org.

---

## Gate B — VPS provision & harden

1. **Stock check (day-of):** Hetzner Cloud console → CX23 (FSN1/NBG1/HEL1);
   if sold out → Netcup VPS 1000 G11 or Contabo Cloud VPS 4+. Min 2 vCPU /
   4 GB RAM / 40 GB NVMe, EU region.
2. Note the **IP** and set DNS A-record `<domain>` → IP with **TTL 300** now
   (low TTL before cutover).
3. SSH in as root (provider console), create `deploy` + install **your pubkey**:
```bash
adduser deploy && usermod -aG sudo deploy
mkdir -p /home/deploy/.ssh
# paste YOUR ssh pubkey into /home/deploy/.ssh/authorized_keys
chmod 700 /home/deploy/.ssh && chmod 600 /home/deploy/.ssh/authorized_keys
chown -R deploy:deploy /home/deploy/.ssh
```

4. **VERIFY key auth BEFORE locking anything down** — open a SECOND terminal
   and confirm `ssh deploy@<IP>` logs in. Only continue if it works.

5. Hardening (only after step 4 passes):
```bash
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
systemctl restart ssh
ufw allow 22,80,443/tcp && ufw --force enable
apt update && apt install -y docker.io docker-compose-v2 caddy fail2ban \
  unattended-upgrades postgresql-client rclone
usermod -aG docker deploy   # NOTE: docker group = root-equivalent; restrict who joins
```

6. Re-verify `ssh deploy@<IP>` still works; `nmap -Pn <IP>` shows only 22/80/443.

## Gate C — Supabase backup, migrations, env & secrets

On the **VPS** (or locally with prod env):

```bash
# 1. Pre-migration backup (MANDATORY)
cd /opt/nexora   # after git clone below
DATABASE_URL=<session-pooler-url> BACKUP_PASSPHRASE=<vault> \
  BACKUP_REMOTE=b2:nexora-backups bash scripts/backup-db.sh
rclone lsl b2:nexora-backups | tail -3   # confirm remote file exists

# 2. Apply pending migrations MANUALLY (never in CI)
npx supabase link --project-ref <ref>
npx supabase migration list --linked     # confirm 2 pending
npx supabase db push --linked            # applies worker_heartbeat + ai_budget_products
npx supabase migration list --linked     # clean
```

Env files on VPS:
```bash
mkdir -p /opt/nexora && cd /opt/nexora && git clone <repo> .   # deploy read-only key
# create .env.production from .env.production.example with REAL values:
install -m 600 -o deploy -g deploy /dev/null .env.production   # then edit as deploy
# required: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
# SUPABASE_SERVICE_ROLE_KEY, META_APP_ID, META_APP_SECRET,
# META_WEBHOOK_VERIFY_TOKEN, OPENROUTER_API_KEY, OPENROUTER_MODEL,
# OPS_HEALTH_TOKEN=$(openssl rand -hex 32), GHCR_OWNER=<github-username>

# backup env (root-only, NOT readable by deploy):
install -m 600 -o root -g root /dev/null /etc/nexora-backup.env
# contains: DATABASE_URL, BACKUP_PASSPHRASE, BACKUP_REMOTE, RETENTION_DAYS=14
```

GitHub repo → Settings → Secrets and variables → Actions:
- `VPS_HOST` = VPS IP · `VPS_USER` = `deploy` · `VPS_SSH_KEY` = private key
  whose pubkey is in `/home/deploy/.ssh/authorized_keys`
- Settings → Environments → `production` → add protection rule
  (required reviewers) so deploy.yml pauses for approval.

## Gate D — DNS, Caddy, deploy, verify

```bash
# on VPS:
cd /opt/nexora
sed -i 's/nexora\.example\.com/<your-domain>/g' Caddyfile
# Caddy systemd is already installed by apt; place Caddyfile at /etc/caddy/Caddyfile
cp Caddyfile /etc/caddy/Caddyfile && systemctl reload caddy

docker login ghcr.io -u <github-username> -p <PAT read:packages>
docker compose --env-file .env.production pull
docker compose --env-file .env.production up -d
sleep 15 && bash scripts/verify-deploy.sh https://<your-domain>
```

Expected: `/api/health` 200 · `/api/ops/health` 401 unauth · bearer returns
`status:"ok"` once worker heartbeat is live (check `worker.stale:false`).

## Gate E — Live smoke, drills, spend caps

```bash
# controlled live smoke (Meta TEST number only — never real customers):
SMOKE_LIVE=1 BASE_URL=https://<your-domain> \
  OPS_HEALTH_TOKEN=<token> META_WEBHOOK_VERIFY_TOKEN=<token> \
  OPENROUTER_API_KEY=<key> bash scripts/smoke-live.sh

# worker recovery drill:
docker compose stop worker    # -> /api/ops/health shows stale within ~90s
docker compose start worker   # -> heartbeat resumes, queued jobs drain

# monitoring cron (as deploy):
(crontab -l; echo '*/5 * * * * cd /opt/nexora && OPS_HEALTH_TOKEN=<t> ALERT_WEBHOOK_URL=<ntfy> bash scripts/ops-check.sh https://<domain> >> /var/log/nexora-ops.log 2>&1') | crontab -

# nightly backup cron (as root, uses /etc/nexora-backup.env):
echo '17 3 * * * set -a; . /etc/nexora-backup.env; set +a; cd /opt/nexora && bash scripts/backup-db.sh >> /var/log/nexora-backup.log 2>&1' | crontab -
```

Then in the dashboard: Settings → AI assistant → set monthly spend cap per
business (F-15). Send a WhatsApp test message → verify AI reply end-to-end.

## Rollback

```bash
cd /opt/nexora
# Image tags are immutable: sha-<full-40-char-commit> or latest.
# List what's on the VPS:  docker images ghcr.io/<owner>/nexora-app
printf 'IMAGE_TAG=sha-<full-commit-sha>\n' > .image-tag   # or: latest
docker compose --env-file .env.production --env-file .image-tag up -d
sleep 15 && bash scripts/verify-deploy.sh https://<your-domain>
```
