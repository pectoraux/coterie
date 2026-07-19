#!/usr/bin/env bash
# Run the demo seed (idempotent — safe to re-run).
set -euo pipefail

cd "$(dirname "$0")/.."

exec bun run seed/index.ts
