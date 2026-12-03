#!/usr/bin/env bash
# Backup & DR helper (Phase 8 M6).
# Produces an encrypted logical dump of the Supabase database and optionally
# copies it OFF the VPS (rclone remote). NEVER writes plaintext dumps into
# the repo. Run on the VPS via cron; pre-migration backups use the same path.
#
# Required env (from .env.production or cron env):
#   DATABASE_URL            Postgres connection string (Supabase dashboard ->
#                           Project Settings -> Database -> connection string,
#                           session pooler or direct). Used by pg_dump.
# Optional:
#   BACKUP_DIR              Local staging dir (default ~/nexora-backups).
#                           Dumps are DELETED from here after offsite copy
#                           unless KEEP_LOCAL=1.
#   BACKUP_PASSPHRASE       If set, dump is encrypted with openssl aes-256-cbc.
#   BACKUP_REMOTE           rclone remote path e.g. "b2:nexora-backups" or
#                           "s3:bucket/prefix". If unset, only local copy kept
#                           (NOT recommended for production).
#   KEEP_LOCAL=1            Keep the local (encrypted) copy after upload.
#   RETENTION_DAYS=14       Delete remote files older than N days (rclone).
#
# Usage:  bash scripts/backup-db.sh
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-$HOME/nexora-backups}"
KEEP_LOCAL="${KEEP_LOCAL:-0}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$BACKUP_DIR/nexora-db-$STAMP.sql"

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL is not set (Supabase dashboard -> Database -> connection string)." >&2
  exit 1
fi
command -v pg_dump >/dev/null || { echo "ERROR: pg_dump not installed (apt install postgresql-client)." >&2; exit 1; }
mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"

echo "[backup] dumping database -> $OUT"
pg_dump "$DATABASE_URL" --no-owner --no-privileges --format=plain --file="$OUT"
chmod 600 "$OUT"

FILE="$OUT"
if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  echo "[backup] encrypting (openssl aes-256-cbc)"
  openssl enc -aes-256-cbc -pbkdf2 -salt -in "$OUT" -out "$OUT.enc" -pass "env:BACKUP_PASSPHRASE"
  rm -f "$OUT"
  FILE="$OUT.enc"
  chmod 600 "$FILE"
fi

if [ -n "${BACKUP_REMOTE:-}" ]; then
  command -v rclone >/dev/null || { echo "ERROR: BACKUP_REMOTE set but rclone not installed." >&2; exit 1; }
  echo "[backup] uploading to $BACKUP_REMOTE"
  rclone copy "$FILE" "$BACKUP_REMOTE" --s3-upload-cutoff 200M
  # retention: prune remote files older than RETENTION_DAYS
  rclone delete "$BACKUP_REMOTE" --min-age "${RETENTION_DAYS}d" --rmdirs 2>/dev/null || true
else
  echo "[backup] WARN: BACKUP_REMOTE unset — backup stays ONLY on this VPS." >&2
fi

if [ "$KEEP_LOCAL" != "1" ] && [ -n "${BACKUP_REMOTE:-}" ]; then
  rm -f "$FILE"
  echo "[backup] local copy removed (offsite only)"
fi

echo "[backup] done: $FILE ($(du -h "$FILE" 2>/dev/null | cut -f1 || echo '?'))"
