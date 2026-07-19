#!/usr/bin/env bash
# Apply pending Prisma migrations in production (PostgreSQL).
#
# NEVER run `prisma migrate dev` in production — it can prompt interactively
# and may reset data. This script only ever runs `migrate deploy`, which
# applies pending migrations from prisma/migrations/ and exits non-zero on
# failure.
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ "${DATABASE_URL:-}" != postgresql://* ]]; then
  echo "[migrate] DATABASE_URL is not a postgresql:// URL." >&2
  echo "[migrate] For SQLite dev use: npm run db:push" >&2
  exit 1
fi

echo "[migrate] applying pending migrations..."
exec npx prisma migrate deploy --schema prisma/schema.postgres.prisma
