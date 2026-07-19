#!/usr/bin/env bash
set -euo pipefail
# Database restore script.
# Usage: ./scripts/restore-db.sh [latest|YYYYMMDDTHHMMSSZ]
BACKUP_FILE="${1:-latest}"
BACKUP_DIR="./backups"

if [[ "$BACKUP_FILE" == "latest" ]]; then
  BACKUP_FILE=$(ls -t "$BACKUP_DIR"/coterie-*.gz 2>/dev/null | head -1)
  if [[ -z "$BACKUP_FILE" ]]; then
    echo "Error: No backups found in $BACKUP_DIR" >&2
    exit 1
  fi
else
  BACKUP_FILE="$BACKUP_DIR/coterie-$BACKUP_FILE.db.gz"
fi

echo "Restoring from: $BACKUP_FILE"

if [[ "${DATABASE_URL:-}" == postgresql://* ]]; then
  gunzip -c "$BACKUP_FILE" | psql "$DATABASE_URL"
elif [[ "${DATABASE_URL:-}" == file:* ]]; then
  DB_PATH="${DATABASE_URL#file:}"
  gunzip -c "$BACKUP_FILE" > "$DB_PATH"
else
  echo "Error: DATABASE_URL not set" >&2
  exit 1
fi
echo "Restore complete"
