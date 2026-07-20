# CI/CD Certification

## Pipeline Overview

The CI/CD pipeline is defined in `.github/workflows/ci.yml` and runs on every push + pull request.

```
Install → Lint → Typecheck → Unit Tests → E2E Tests → Security Scan → Docker Build → Deploy
```

## Pipeline Stages

### 1. Quality (lint + typecheck)
- `npm run lint` (ESLint)
- `npx tsc --noEmit` (TypeScript)
- Fails on any error

### 2. Unit Tests
- `npm test` (Vitest, 132 tests)
- Uses SQLite test database (`db/test.db`)
- Coverage report optional (`npm run test:coverage`)

### 3. E2E Tests
- `npm run e2e` (Playwright, 10 tests)
- Starts dev server, runs browser tests
- Uploads playwright-report artifact on failure

### 4. Security Scan
- CodeQL (GitHub-native SAST)
- npm audit (dependency vulnerabilities)
- Trivy (container scan)
- Gitleaks (secret scan)
- Runs in parallel with tests

### 5. Docker Build
- Multi-stage build (deps → builder → runner)
- Pushed to GitHub Container Registry
- Only on `main` branch

### 6. Deploy
- **Preview** (PRs): Vercel preview deployment
- **Production** (main push): Vercel production deployment
- Manual: Docker / Cloud Run via workflow dispatch

## Deployment Strategies

### Blue-Green Deployment

**Vercel**: Automatic — each deployment gets a unique URL. Promote to production instantly. Rollback by promoting the previous deployment:
```bash
vercel promote <previous-deployment-url> --prod
```

**Docker**: Two containers behind nginx:
```nginx
upstream coterie_blue { server blue:3000; }
upstream coterie_green { server green:3000; }

# Active = blue
map $host $upstream { default coterie_blue; }

server {
  location / { proxy_pass http://$upstream; }
}
```
Switch: update the map to `coterie_green`, reload nginx.

**Cloud Run**: Deploy new revision with `--no-traffic`, then split traffic:
```bash
gcloud run deploy coterie --image new --no-traffic
gcloud run services update-traffic coterie --to-revisions=LATEST=100
```

### Canary Deployment

**Vercel**: Use Skew Protection + gradual rollout:
```bash
vercel --prod  # deploys to production
# Monitor for 5 minutes
# If healthy, keep. If not, rollback.
```

**Cloud Run**: Traffic splitting:
```bash
gcloud run deploy coterie --image new --no-traffic
gcloud run services update-traffic coterie --to-revisions=LATEST=5,PREVIOUS=95
# Monitor. If OK:
gcloud run services update-traffic coterie --to-revisions=LATEST=100
```

### Automatic Rollback

**Triggers**:
- Error rate > 5% for 2 minutes
- p95 latency > 2s for 2 minutes
- Health check fails for 1 minute

**Vercel**: Automatic rollback is built-in (enable in project settings).

**Docker**: Use a health-check script:
```bash
#!/bin/bash
# scripts/rollback.sh
HEALTH_URL="http://localhost:3000/api/health"
if ! curl -sf "$HEALTH_URL" | grep -q '"ok"'; then
  echo "Health check failed — rolling back"
  docker compose rollback  # or switch nginx upstream
  exit 1
fi
```

## Database Migration Validation

### Pre-Deploy
```bash
# Check migration status (must report "no pending migrations")
npx prisma migrate status --schema prisma/schema.postgres.prisma
```

### Post-Deploy
```bash
# Verify schema is in sync
npx prisma migrate status --schema prisma/schema.postgres.prisma
# Run smoke tests
./scripts/smoke-test.sh
```

### Migration Rollback
```bash
# 1. Restore from backup (preferred)
./scripts/restore-db.sh latest

# 2. Or mark migration as rolled back
npx prisma migrate resolve --rolled-back <migration_name>
```

## Preview Environments

### Vercel
- Automatic per PR (preview URL)
- Connected to a preview database (Neon branching or separate DB)
- E2E tests can run against the preview URL

### Docker
- Use `docker-compose.dev.yml` for local preview
- CI can spin up a preview container for testing

## Smoke Tests

### `scripts/smoke-test.sh`
```bash
#!/usr/bin/env bash
set -euo pipefail
BASE_URL="${1:-http://localhost:3000}"
echo "Smoke testing $BASE_URL..."

# 1. Health check
curl -sf "$BASE_URL/api/health" | grep -q '"ok"' || { echo "FAIL: health"; exit 1; }
echo "✓ Health"

# 2. Readiness check
curl -sf "$BASE_URL/api/readiness" | grep -q '"ready"' || { echo "FAIL: readiness"; exit 1; }
echo "✓ Readiness"

# 3. Public endpoint
curl -sf "$BASE_URL/api/plans" | grep -q 'plans' || { echo "FAIL: plans"; exit 1; }
echo "✓ Plans API"

# 4. Metrics
curl -sf "$BASE_URL/api/metrics" > /dev/null || { echo "FAIL: metrics"; exit 1; }
echo "✓ Metrics"

echo "All smoke tests passed."
```

### Post-Deploy Verification
```bash
# scripts/post-deploy-check.sh
#!/usr/bin/env bash
set -euo pipefail
BASE_URL="${1:-http://localhost:3000}"
./scripts/smoke-test.sh "$BASE_URL"

# Additional checks
echo "Checking database connectivity..."
curl -sf "$BASE_URL/api/readiness" | grep -q '"db":"ok"' || { echo "FAIL: DB"; exit 1; }

echo "Checking storage..."
curl -sf "$BASE_URL/api/readiness" | grep -q '"storage":"ok"' || { echo "FAIL: Storage"; exit 1; }

echo "Post-deploy verification passed."
```

## Branch Protection Rules

Recommend configuring on GitHub:
- Require pull request reviews (1+ approver)
- Require status checks: `quality`, `unit-tests`, `e2e-tests`, `security`
- Require branches up to date before merging
- Require signed commits
- Require linear history

## Secrets Management

### Required GitHub Secrets
| Secret | Used by | Purpose |
|--------|---------|---------|
| `VERCEL_TOKEN` | deploy jobs | Vercel deployment |
| `VERCEL_PROJECT_ID` | deploy jobs | Vercel project |
| `VERCEL_ORG_ID` | deploy jobs | Vercel org |
| `GITHUB_TOKEN` | security | CodeQL (automatic) |

### Rotation
- Rotate `VERCEL_TOKEN` every 90 days
- Rotate `NEXTAUTH_SECRET` annually (see SECURITY.md)
- Rotate PaySwap keys if compromised (see DISASTER-RECOVERY.md)
