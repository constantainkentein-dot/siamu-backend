#!/usr/bin/env bash
set -euo pipefail

# Cron backup script for siamu_db (retains last 7 days)
# Example crontab:
#   0 2 * * * /path/to/siamu-backend/scripts/backup-db.sh >> /var/log/siamu-backup.log 2>&1

BACKUP_DIR="${BACKUP_DIR:-./backups/postgres}"
RETENTION_DAYS="${RETENTION_DAYS:-7}"
DATABASE_URL="${DATABASE_URL:-postgresql://kenstein@localhost:5432/siamu_db}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
OUT_FILE="${BACKUP_DIR}/siamu_db_${TIMESTAMP}.sql.gz"

mkdir -p "$BACKUP_DIR"

pg_dump "$DATABASE_URL" | gzip -c > "$OUT_FILE"

find "$BACKUP_DIR" -type f -name 'siamu_db_*.sql.gz' -mtime +"$RETENTION_DAYS" -delete

echo "[$(date -Iseconds)] Backup completed: $OUT_FILE"
