#!/usr/bin/env bash
set -euo pipefail
# Post-deploy smoke test — verifies the app is healthy after deployment.
# Usage: ./scripts/smoke-test.sh [BASE_URL]
BASE_URL="${1:-http://localhost:3000}"
echo "Smoke testing $BASE_URL..."

# 1. Health check (liveness)
if curl -sf "$BASE_URL/api/health" | grep -q '"ok"'; then
  echo "✓ Health check passed"
else
  echo "✗ Health check FAILED" >&2
  exit 1
fi

# 2. Readiness check (DB + storage)
if curl -sf "$BASE_URL/api/readiness" | grep -q '"ready"'; then
  echo "✓ Readiness check passed"
else
  echo "✗ Readiness check FAILED" >&2
  exit 1
fi

# 3. Public API endpoint
if curl -sf "$BASE_URL/api/plans" | grep -q 'plans'; then
  echo "✓ Plans API passed"
else
  echo "✗ Plans API FAILED" >&2
  exit 1
fi

# 4. Metrics endpoint
if curl -sf "$BASE_URL/api/metrics" > /dev/null 2>&1; then
  echo "✓ Metrics endpoint passed"
else
  echo "✗ Metrics endpoint FAILED" >&2
  exit 1
fi

# 5. OpenAPI spec
if curl -sf "$BASE_URL/api-doc" | grep -q 'openapi'; then
  echo "✓ OpenAPI spec passed"
else
  echo "✗ OpenAPI spec FAILED" >&2
  exit 1
fi

echo ""
echo "All smoke tests passed. ✓"
