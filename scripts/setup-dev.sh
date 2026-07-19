#!/usr/bin/env bash
# Clone-and-run dev setup.
#
#   1. Copies .env.example → .env if .env is missing.
#   2. Generates a fresh NEXTAUTH_SECRET and writes it into .env.
#   3. Pushes the SQLite schema (creates ./db/custom.db if missing).
#   4. Runs the demo seed.
#   5. Starts the dev server on http://localhost:3000.
#
# Safe to re-run: every step is idempotent.
set -euo pipefail

cd "$(dirname "$0")/.."

echo "[setup-dev] Coterie — zero-config development setup"
echo

# ── 1. .env ────────────────────────────────────────────────────────────────
if [ ! -f .env ]; then
  echo "[setup-dev] copying .env.example → .env"
  cp .env.example .env
else
  echo "[setup-dev] .env already exists — leaving it untouched"
fi

# ── 2. NEXTAUTH_SECRET ─────────────────────────────────────────────────────
if grep -q '^NEXTAUTH_SECRET=""$' .env 2>/dev/null; then
  if command -v openssl >/dev/null 2>&1; then
    SECRET="$(openssl rand -hex 32)"
  else
    SECRET="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
  fi
  echo "[setup-dev] generating NEXTAUTH_SECRET"
  # Replace the empty value in-place.
  if sed --version >/dev/null 2>&1; then
    sed -i "s|^NEXTAUTH_SECRET=\"\"$|NEXTAUTH_SECRET=\"${SECRET}\"|" .env
  else
    # BSD sed (macOS)
    sed -i '' "s|^NEXTAUTH_SECRET=\"\"$|NEXTAUTH_SECRET=\"${SECRET}\"|" .env
  fi
else
  echo "[setup-dev] NEXTAUTH_SECRET already set — leaving it untouched"
fi

# ── 3. SQLite schema ───────────────────────────────────────────────────────
echo "[setup-dev] pushing SQLite schema (prisma db push)"
npx prisma db push --skip-generate

# ── 4. Seed ────────────────────────────────────────────────────────────────
echo "[setup-dev] running demo seed"
bun run seed/index.ts || npx tsx seed/index.ts

# ── 5. Start dev server ───────────────────────────────────────────────────
echo
echo "[setup-dev] ✅ ready — starting dev server on http://localhost:3000"
echo "[setup-dev] demo login: you@coterie.app / demo1234"
echo
exec npm run dev
