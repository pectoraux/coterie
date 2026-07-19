#!/usr/bin/env bash
# Start the production server. Uses PORT from the environment (default 3000).
set -euo pipefail

cd "$(dirname "$0")/.."

export NODE_ENV="${NODE_ENV:-production}"
export PORT="${PORT:-3000}"

# Run migrations if DATABASE_URL points at Postgres. SQLite dev uses
# `prisma db push` (run via scripts/dev.sh), so skip it here.
if [[ "${DATABASE_URL:-}" == postgresql://* ]]; then
  echo "[start] applying pending migrations (postgres)..."
  npx prisma migrate deploy --schema prisma/schema.postgres.prisma
fi

# Run the standalone server produced by `npm run build`.
# Falls back to `next start` if the standalone bundle is missing.
if [ -f ".next/standalone/server.js" ]; then
  exec node .next/standalone/server.js
else
  echo "[start] standalone bundle missing — falling back to 'next start'"
  exec npx next start -p "$PORT"
fi
