# Coterie — CI/CD Guide

This document describes the GitHub Actions pipeline, the secrets it
needs, and how to run the pipeline locally.

> **See also:** [`docs/MONITORING.md`](./MONITORING.md) for runtime
> observability, [`docs/ENVIRONMENT.md`](./ENVIRONMENT.md) for env vars.

---

## 1. Pipeline overview

The CI pipeline lives in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)
and runs on every push to `main` / `develop` and on every PR to `main`.

```
                ┌──────────────────────────────────────────┐
                │  quality (lint + typecheck)               │
                └──────────────────┬───────────────────────┘
                                   │
        ┌──────────────────────────┼──────────────────────────┐
        ▼                          ▼                          ▼
  ┌───────────┐            ┌──────────────┐           ┌─────────────┐
  │ unit-tests│            │   security   │           │             │
  │ (vitest)  │            │ (audit+CodeQL)│          │             │
  └─────┬─────┘            └──────┬───────┘           │             │
        │                         │                   │             │
        ▼                         │                   │             │
  ┌───────────┐                   │                   │             │
  │ e2e-tests │                   │                   │             │
  │(playwright)│                  │                   │             │
  └─────┬─────┘                   │                   │             │
        │                         │                   │             │
        ├─────────────────────────┴───────────────────┘             │
        │                                                            │
        ├─[main]──► docker build                                     │
        │                                                            │
        ├─[PR]───► deploy-preview (Vercel)  ◄────────────────────────┘
        │
        └─[main]──► deploy-production (Vercel)
```

### Jobs

| # | Job | Runner | Triggers | Depends on |
|---|---|---|---|---|
| 1 | `quality` | ubuntu-latest | push, PR | — |
| 2 | `unit-tests` | ubuntu-latest | push, PR | quality |
| 3 | `e2e-tests` | ubuntu-latest | push, PR | unit-tests |
| 4 | `security` | ubuntu-latest | push, PR | quality |
| 5 | `docker` | ubuntu-latest | push (main only) | unit-tests + e2e-tests |
| 6 | `deploy-preview` | ubuntu-latest | PR | unit-tests + e2e-tests + security |
| 7 | `deploy-production` | ubuntu-latest | push (main only) | docker + security |

The full pipeline takes ~10–15 minutes on a clean run; caching (npm +
Docker layer cache + Playwright browser cache) brings repeat runs
down to ~5 minutes.

### Concurrency

```yaml
concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true
```

A new push to a PR branch cancels the in-progress run for that branch
— saves CI minutes on rapid pushes.

---

## 2. Secrets

Configure under **Settings → Secrets and variables → Actions**.

### 2.1 Required for Vercel deploys

| Secret | Description |
|---|---|
| `VERCEL_TOKEN` | Personal access token from Vercel (account settings → Tokens). |
| `VERCEL_PROJECT_ID` | Project ID (project settings → General → Project ID). |
| `VERCEL_ORG_ID` | Team / user ID (project settings → General → Org ID). |

### 2.2 Required for Cloud Run deploys

| Secret | Description |
|---|---|
| `GCP_PROJECT_ID` | GCP project id (e.g. `coterie-prod`). |
| `GCP_SA_KEY` | Base64-encoded service-account JSON key. |
| `DATABASE_URL` | Postgres URL for the target environment. |
| `NEXTAUTH_SECRET` | NextAuth JWT secret. |
| `PAYSWAP_API_KEY` | PaySwap API key. |
| `PAYSWAP_API_URL` | PaySwap base URL. |
| `PAYSWAP_API_SECRET` | PaySwap HMAC signing secret. |
| `PAYSWAP_WEBHOOK_SECRET` | PaySwap webhook verification secret. |

### 2.3 Auto-provided by GitHub

| Secret | Used for |
|---|---|
| `GITHUB_TOKEN` | GHCR push (Docker image), PR comments. |

---

## 3. Running the pipeline locally

### 3.1 With `act` (recommended)

[`act`](https://github.com/nektos/act) runs GitHub Actions locally in
Docker. Install it, then:

```bash
# Run the full CI pipeline (push event on main):
act push -W .github/workflows/ci.yml

# Run a single job:
act -j unit-tests -W .github/workflows/ci.yml

# Simulate a PR:
act pull_request -W .github/workflows/ci.yml
```

`act` doesn't support every action (e.g. CodeQL), but it's good
enough for the lint/typecheck/test jobs. Pass secrets via `--secret-file`:

```bash
# secrets.env:
# VERCEL_TOKEN=...
# VERCEL_PROJECT_ID=...
# VERCEL_ORG_ID=...

act -j deploy-preview --secret-file secrets.env -W .github/workflows/ci.yml
```

### 3.2 Manual steps (no Docker)

Replicate the pipeline by hand:

```bash
# Quality
npm ci
npm run lint
npx tsc --noEmit

# Unit tests
npx prisma db push --skip-generate
npm test

# E2E tests
npx playwright install --with-deps chromium
npx prisma db push --skip-generate
npm run db:seed
npm run e2e

# Security
npm audit --audit-level=moderate

# Docker build
docker build -t coterie:local .

# Vercel deploy
npx vercel --token $VERCEL_TOKEN --yes       # preview
npx vercel --prod --token $VERCEL_TOKEN --yes # production
```

---

## 4. Branch protection rules

Recommended settings for `main` (configure under **Settings →
Branches → Branch protection rules**):

| Rule | Value | Why |
|---|---|---|
| Require pull request before merging | ✓ | Forces review. |
| Required approvals | 1+ | Code review. |
| Dismiss stale approvals on new push | ✓ | Re-review on changes. |
| Require status checks to pass | ✓ | Blocks merge on red CI. |
| Required status checks | `quality`, `unit-tests`, `e2e-tests`, `security` | All four must pass. |
| Require branches up to date before merging | ✓ | Avoids merge-skew failures. |
| Require conversation resolution before merging | ✓ | No unresolved threads. |
| Require linear history | ✓ | Clean git log. |
| Do not allow bypassing the above settings | ✓ | Even admins must follow. |

For `develop` (the integration branch): same as `main` but with
required approvals = 0 (fast iteration).

---

## 5. Deployment promotion

### 5.1 Preview → Production (Vercel)

The pipeline auto-deploys every PR to a Vercel **preview** environment.
The preview URL is posted as a check run on the PR.

To promote a preview to production:

1. Merge the PR → `deploy-production` runs automatically on the next
   push to `main`.
2. Or, manually: `npx vercel --prod --token $VERCEL_TOKEN --yes`.

### 5.2 Docker → Production (GHCR → your orchestrator)

The `docker` job (on `main` push) builds + tags the image but does NOT
push to a registry. To push to GHCR, run the
[`deploy-docker.yml`](../.github/workflows/deploy-docker.yml) workflow
manually (or push a `v*` tag).

```bash
# Trigger via tag:
git tag v0.4.0
git push origin v0.4.0

# Then deploy the image with your orchestrator:
docker pull ghcr.io/<org>/coterie:v0.4.0
docker run -d -p 3000:3000 ghcr.io/<org>/coterie:v0.4.0
```

### 5.3 Cloud Run (manual)

The [`deploy-cloud-run.yml`](../.github/workflows/deploy-cloud-run.yml)
workflow is **manual trigger only** — it builds + pushes to Artifact
Registry + deploys to Cloud Run with `--no-traffic` so the operator
can smoke-test on a `preview-<sha>` URL before flipping traffic.

After smoke-testing:

```bash
gcloud run services update-traffic coterie-production \
  --region us-central1 \
  --to-tags preview-abc1234=100
```

---

## 6. Adding a new job

1. Append a new job to `.github/workflows/ci.yml` (or create a new
   workflow file).
2. Set `needs:` to chain it after the appropriate upstream job.
3. Set `if:` to gate it on the right event (e.g. `if: github.ref == 'refs/heads/main'`).
4. Add the new job's name to the "Required status checks" branch
   protection rule (see §4).
5. Document the new job here in §1.

### Conventions

* Always `uses: actions/checkout@v4` first.
* Always `uses: actions/setup-node@v4` with `cache: npm` — saves
  ~30s on repeat runs.
* Use `npm ci` (not `npm install`) — fails fast on lockfile drift.
* For long-running jobs, set a `timeout-minutes` to avoid runaway
  runs burning minutes.
* Upload artifacts (`actions/upload-artifact@v4`) for any reports
  (Playwright, vitest coverage, build output).

---

## 7. Troubleshooting

### "npm ci" fails with lockfile drift

The lockfile is out of sync with `package.json`. Run `npm install`
locally, commit the updated `package-lock.json`, and push.

### Playwright tests fail in CI but pass locally

Most often a timing issue — CI runners are slower than dev machines.
Check the Playwright report artifact (`playwright-report/`) for a
trace. Add `await page.waitFor...` calls as needed.

### CodeQL analysis fails with "out of memory"

The default CodeQL RAM is 2GB. For a large repo, bump it:

```yaml
- uses: github/codeql-action/init@v3
  with:
    languages: javascript-typescript
    ram: 4096
```

### Vercel deploy fails with "Project not found"

Check `VERCEL_PROJECT_ID` — it's the project ID, not the project name.
Re-copy from Vercel → project settings → General.

### Docker build fails with "no space left on device"

The GHA cache is full. Run the workflow with `cache-to: type=gha,mode=max`
replaced by `cache-to: type=inline` once, or clear the cache from the
Actions settings page.
