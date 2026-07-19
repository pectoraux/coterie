#!/usr/bin/env bash
# Production build — produces a standalone Next.js server bundle.
set -euo pipefail

cd "$(dirname "$0")/.."

# Generate the Prisma client (the build imports @prisma/client types).
npx prisma generate

# Build the standalone bundle + copy .next/static and public into it
# (matches the existing `build` script in package.json).
exec npm run build
