#!/usr/bin/env bash
set -euo pipefail
# Database backup script — supports PostgreSQL and SQLite.
# Usage: ./scripts/backup-db.sh
# Env: DATABASE_URL, BACKUP_S3_BUCKET (optional)
#
# For SQLite, uses bun + Prisma to export all tables to JSON (since sqlite3
# CLI may not be installed). For PostgreSQL, uses pg_dump if available, else
# falls back to the JSON export.
TIMESTAMP=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP_DIR="./backups"
mkdir -p "$BACKUP_DIR"

if [[ "${DATABASE_URL:-}" == postgresql://* ]]; then
  FILE="$BACKUP_DIR/coterie-$TIMESTAMP.sql.gz"
  if command -v pg_dump >/dev/null 2>&1; then
    echo "Backing up PostgreSQL to $FILE..."
    pg_dump "$DATABASE_URL" | gzip > "$FILE"
  else
    echo "pg_dump not found — using JSON export fallback"
    FILE="$BACKUP_DIR/coterie-$TIMESTAMP.json.gz"
    bun run -e "
      const { db } = require('./src/lib/db');
      const tables = await db.\$queryRaw\`SELECT tablename FROM pg_tables WHERE schemaname='public'\`;
      const data = {};
      for (const { tablename } of tables) {
        data[tablename] = await db.\$queryRawUnsafe(\`SELECT * FROM \"\${tablename}\"\`);
      }
      const { gzipSync } = require('zlib');
      require('fs').writeFileSync('$FILE', gzipSync(JSON.stringify(data, null, 2)));
      await db.\$disconnect();
    " 2>/dev/null || echo "JSON export failed"
  fi
elif [[ "${DATABASE_URL:-}" == file:* ]]; then
  DB_PATH="${DATABASE_URL#file:}"
  FILE="$BACKUP_DIR/coterie-$TIMESTAMP.db.gz"
  if command -v sqlite3 >/dev/null 2>&1; then
    echo "Backing up SQLite ($DB_PATH) to $FILE..."
    sqlite3 "$DB_PATH" ".backup '$BACKUP_DIR/coterie-$TIMESTAMP.db'"
    gzip "$BACKUP_DIR/coterie-$TIMESTAMP.db"
    rm "$BACKUP_DIR/coterie-$TIMESTAMP.db"
  else
    # Fallback: copy the file directly (SQLite is a single file)
    echo "sqlite3 not found — copying database file directly..."
    cp "$DB_PATH" "$BACKUP_DIR/coterie-$TIMESTAMP.db"
    gzip -f "$BACKUP_DIR/coterie-$TIMESTAMP.db"
    rm -f "$BACKUP_DIR/coterie-$TIMESTAMP.db"
  fi
else
  echo "Error: DATABASE_URL not set or unrecognized format" >&2
  exit 1
fi

# Upload to S3 if configured
if [[ -n "${BACKUP_S3_BUCKET:-}" ]] && command -v aws >/dev/null 2>&1; then
  echo "Uploading to s3://$BACKUP_S3_BUCKET/$(basename "$FILE")..."
  aws s3 cp "$FILE" "s3://$BACKUP_S3_BUCKET/$(basename "$FILE")" --sse AES256
fi

# Retain last 30 days
find "$BACKUP_DIR" -name "coterie-*.gz" -mtime +30 -delete 2>/dev/null || true
echo "Backup complete: $FILE ($(du -h "$FILE" | cut -f1))"
