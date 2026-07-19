#!/usr/bin/env bash
# Start the Coterie dev server against SQLite (zero-config).
# Falls back to .env.example values when .env is missing.
set -euo pipefail

cd "$(dirname "$0")/.."

# Make sure the local SQLite database exists and the schema is applied.
if [ ! -f .env ]; then
  echo "[dev] no .env found — copying .env.example"
  cp .env.example .env
fi

# Ensure SQLite schema is in sync (idempotent, preserves data).
npx prisma db push --skip-generate

# Run the Next.js dev server (port 3000). Tees output to dev.log so the
# sandbox preview panel can tail it.
exec npm run dev
