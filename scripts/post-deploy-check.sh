#!/usr/bin/env bash
set -euo pipefail
# Post-deploy verification — comprehensive check after deployment.
# Usage: ./scripts/post-deploy-check.sh [BASE_URL]
BASE_URL="${1:-http://localhost:3000}"

echo "Post-deploy verification for $BASE_URL"
echo "========================================"

# Run smoke tests first
./scripts/smoke-test.sh "$BASE_URL"

echo ""
echo "Additional checks..."

# DB connectivity
DB_STATUS=$(curl -sf "$BASE_URL/api/readiness" | grep -o '"db":"[^"]*"' | cut -d'"' -f4)
if [ "$DB_STATUS" = "ok" ]; then
  echo "✓ Database: OK"
else
  echo "✗ Database: $DB_STATUS" >&2
  exit 1
fi

# Storage connectivity
STORAGE_STATUS=$(curl -sf "$BASE_URL/api/readiness" | grep -o '"storage":"[^"]*"' | cut -d'"' -f4)
if [ "$STORAGE_STATUS" = "ok" ]; then
  echo "✓ Storage: OK"
else
  echo "✗ Storage: $STORAGE_STATUS" >&2
  exit 1
fi

# Security headers
CSP=$(curl -sI "$BASE_URL" | grep -i "content-security-policy" | head -1)
if [ -n "$CSP" ]; then
  echo "✓ Security headers: present"
else
  echo "⚠ Security headers: missing (check middleware)"
fi

echo ""
echo "Post-deploy verification passed. ✓"
