#!/usr/bin/env bash
set -euo pipefail
# Database backup script — supports PostgreSQL and SQLite.
# Usage: ./scripts/backup-db.sh
# Env: DATABASE_URL, BACKUP_S3_BUCKET (optional)
TIMESTAMP=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP_DIR="./backups"
mkdir -p "$BACKUP_DIR"

if [[ "${DATABASE_URL:-}" == postgresql://* ]]; then
  FILE="$BACKUP_DIR/coterie-$TIMESTAMP.sql.gz"
  echo "Backing up PostgreSQL to $FILE..."
  pg_dump "$DATABASE_URL" | gzip > "$FILE"
elif [[ "${DATABASE_URL:-}" == file:* ]]; then
  DB_PATH="${DATABASE_URL#file:}"
  FILE="$BACKUP_DIR/coterie-$TIMESTAMP.db.gz"
  echo "Backing up SQLite ($DB_PATH) to $FILE..."
  sqlite3 "$DB_PATH" ".backup '$BACKUP_DIR/coterie-$TIMESTAMP.db'"
  gzip "$BACKUP_DIR/coterie-$TIMESTAMP.db"
  rm "$BACKUP_DIR/coterie-$TIMESTAMP.db"
  FILE="$BACKUP_DIR/coterie-$TIMESTAMP.db.gz"
else
  echo "Error: DATABASE_URL not set or unrecognized format" >&2
  exit 1
fi

# Upload to S3 if configured
if [[ -n "${BACKUP_S3_BUCKET:-}" ]]; then
  echo "Uploading to s3://$BACKUP_S3_BUCKET/$(basename "$FILE")..."
  aws s3 cp "$FILE" "s3://$BACKUP_S3_BUCKET/$(basename "$FILE")" --sse AES256
fi

# Retain last 30 days
find "$BACKUP_DIR" -name "coterie-*.gz" -mtime +30 -delete 2>/dev/null || true
echo "Backup complete: $FILE ($(du -h "$FILE" | cut -f1))"
