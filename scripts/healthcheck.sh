#!/usr/bin/env bash
# Health check for Docker / load balancers. Exits 0 if the app is healthy.
# Targets the liveness endpoint. For readiness (DB connectivity) use
# /api/readiness instead.
set -euo pipefail

HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-3000}"
URL="http://${HOST}:${PORT}/api/health"

# curl: -fsS = silent + fail-on-error + show errors; --max-time bounds the call.
curl -fsS --max-time 5 "$URL" >/dev/null
