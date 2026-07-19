# Coterie — Environment Variables Reference

This document is the **canonical reference** for every environment variable
the Coterie codebase reads. It is generated from `grep -rn "process.env"`
across `src/` and is grouped by category.

- Template files: [`.env.example`](../.env.example),
  [`.env.development`](../.env.development), [`.env.test`](../.env.test),
  [`.env.staging.example`](../.env.staging.example),
  [`.env.production.example`](../.env.production.example).
- The app loads `.env` via [Next.js's built-in loader](https://nextjs.org/docs/app/building-your-application/configuring/environment-variables)
  (Dotenv-compatible). Server-side vars are NOT exposed to the browser unless
  prefixed with `NEXT_PUBLIC_` (Coterie has no `NEXT_PUBLIC_` vars —
  everything is server-only).
- For deployment guides see [DEPLOYMENT.md](../DEPLOYMENT.md).

---

## Conventions

- **Required in prod** — must be set for production. A missing value either
  fails boot or silently degrades a critical security property (e.g. request
  signing, JWT verification).
- **Required** — must be set in EVERY environment, including dev.
- **Optional** — has a sensible default; only override if you need to.
- Secrets should be stored in your platform's secret manager (Vercel env /
  AWS Secrets Manager / Google Secret Manager) rather than committed files.

---

## 1. Database

| Variable | Required | Required in prod | Default | Description | Example |
|---|---|---|---|---|---|
| `DATABASE_URL` | Yes | Yes | — | Prisma database URL. SQLite (`file:`) for dev/test; PostgreSQL (`postgresql://`) for staging/prod. Front Prod Postgres with PgBouncer and append `?pgbouncer=true&connection_limit=1` for transactions. | `file:./db/custom.db` <br> `postgresql://user:pass@host:5432/coterie?schema=public` |

---

## 2. Auth

| Variable | Required | Required in prod | Default | Description | Example |
|---|---|---|---|---|---|
| `NEXTAUTH_SECRET` | No* | Yes | dev fallback | JWT signing secret. Generate with `openssl rand -hex 32`. *A dev-only fallback is used when empty, but a missing secret in production is a critical security vulnerability. | `a1b2c3...` (64 hex chars) |
| `NEXTAUTH_URL` | Yes | Yes | `http://localhost:3000` | Public URL of the deployment — used for canonical redirects, OAuth callbacks, and magic-link emails. MUST match the hostname the user sees. | `https://app.coterie.com` |
| `DEMO_ENVIRONMENT` | No | Yes (must be `false`) | `true` | Master switch for demo logins (`you@coterie.app` / `demo1234`), the dev-mode banner, and demo affordances. Defaults to `true` so local dev works zero-config. | `false` |

---

## 3. OAuth providers (all optional)

Leave any of these blank to disable that provider. Configure redirect URI as
`${NEXTAUTH_URL}/api/auth/callback/<provider>`.

| Variable | Required | Required in prod | Default | Description |
|---|---|---|---|---|
| `GOOGLE_CLIENT_ID` | No | Only if Google enabled | `""` | Google OAuth 2.0 client ID. |
| `GOOGLE_CLIENT_SECRET` | No | Only if Google enabled | `""` | Google OAuth 2.0 client secret. |
| `GITHUB_CLIENT_ID` | No | Only if GitHub enabled | `""` | GitHub OAuth app client ID. |
| `GITHUB_CLIENT_SECRET` | No | Only if GitHub enabled | `""` | GitHub OAuth app client secret. |
| `APPLE_CLIENT_ID` | No | Only if Apple enabled | `""` | Apple Sign-In Services ID. |
| `APPLE_CLIENT_SECRET` | No | Only if Apple enabled | `""` | Apple-signed JWT client secret. |
| `APPLE_TEAM_ID` | No | Only if Apple enabled | `""` | Apple Developer Team ID (10 chars). |
| `APPLE_KEY_ID` | No | Only if Apple enabled | `""` | Apple Sign In key ID (10 chars). |
| `APPLE_PRIVATE_KEY` | No | Only if Apple enabled | `""` | Apple Sign In private key (PEM, no headers). |

---

## 4. SMTP (magic-link email)

| Variable | Required | Required in prod | Default | Description | Example |
|---|---|---|---|---|---|
| `SMTP_HOST` | No | Yes (if magic-link auth enabled) | `""` | SMTP server hostname. Leaving blank disables the Email provider (magic-link URLs are logged to stdout instead). | `smtp.mailgun.org` |
| `SMTP_PORT` | No | No | `587` | SMTP server port. `465` implies `SMTP_SECURE=true`. | `587` |
| `SMTP_USER` | No | No | `""` | SMTP auth username. Blank = no auth. | `postmaster@app.coterie.com` |
| `SMTP_PASSWORD` | No | No | `""` | SMTP auth password. | `••••` |
| `SMTP_SECURE` | No | No | `false` | `true` for port 465 (TLS), `false` for 587 (STARTTLS). | `false` |
| `EMAIL_FROM` | No | Yes (if magic-link auth enabled) | `no-reply@coterie.app` | The `From:` header on magic-link emails. | `Coterie <no-reply@coterie.app>` |

> **Note**: code reads `EMAIL_FROM` (not `SMTP_FROM`). Older docs may reference
> `SMTP_FROM` — that was a documentation typo fixed in S7-S8.

---

## 5. Payment (PaySwap)

| Variable | Required | Required in prod | Default | Description | Example |
|---|---|---|---|---|---|
| `PAYMENT_PROVIDER` | No | Yes | `mock` | Active payment provider. PRIMARY selector — overrides `AppConfig.paymentProvider`. One of: `mock`, `payswap-mock`, `payswap-sandbox`, `payswap`. | `payswap` |
| `PAYSWAP_API_URL` | No | Yes (if PaySwap enabled) | `https://api.payswap.io` | PaySwap REST API base URL. | `https://api.payswap.io` |
| `PAYSWAP_API_KEY` | No | Yes (if PaySwap enabled) | `""` | PaySwap API key (sent as `Authorization: Bearer`). | `pk_live_...` |
| `PAYSWAP_API_SECRET` | No | Yes (if `payswap`) | `""` | HMAC secret for REQUEST signing (`X-PaySwap-Signature` header). Optional in sandbox; REQUIRED in production — unsigned production requests are rejected with 401. | `0xdeadbeef...` |
| `PAYSWAP_WEBHOOK_SECRET` | No | Yes (if PaySwap enabled) | `""` | HMAC secret for WEBHOOK verification (used by `webhook-handler.ts`, NOT the client). | `0xfeedface...` |
| `PAYSWAP_ENVIRONMENT` | No | No | `sandbox` | PaySwap environment label — sent as `X-PaySwap-Environment`. NOTE: the Production/Sandbox providers hardcode this header; the var is only consulted by the base PaySwapPaymentProvider. | `production` |
| `PAYMENT_INTENT_POLL_TIMEOUT_MS` | No | No | `300000` | How long (ms) the payment-webhook worker polls PaySwap for an intent to transition to `succeeded` before giving up. Default 5 min. | `300000` |

---

## 6. Storage

| Variable | Required | Required in prod | Default | Description | Example |
|---|---|---|---|---|---|
| `STORAGE_PROVIDER` | No | Yes (must NOT be `local`) | `local` | Object storage backend. One of: `local`, `s3`, `gcs`, `firebase`. `local` writes to the filesystem — DO NOT use in prod (ephemeral on serverless/containers). | `s3` |
| `LOCAL_STORAGE_DIR` | No | No | `./storage` | Filesystem directory for `local` provider. | `./storage` |
| `LOCAL_STORAGE_SECRET` | No | No | falls back to `NEXTAUTH_SECRET` | HMAC secret for signing local-storage URLs. | `0x...` |
| `S3_BUCKET` | No | Yes (if `s3`) | `""` | S3 bucket name. | `coterie-media` |
| `S3_REGION` | No | Yes (if `s3`) | `""` | AWS region for the bucket. | `us-east-1` |
| `S3_ACCESS_KEY_ID` | No | Yes (if `s3` + no IAM role) | `""` | AWS access key. Leave blank to use the SDK default credential chain (IAM role / Workload Identity). | `AKIA...` |
| `S3_SECRET_ACCESS_KEY` | No | Yes (if `s3` + no IAM role) | `""` | AWS secret access key. | `••••` |
| `S3_ENDPOINT` | No | No | `""` | Custom endpoint for S3-compatible stores (MinIO, R2, B2, DigitalOcean Spaces). | `https://xxx.r2.cloudflarestorage.com` |
| `S3_PUBLIC_BASE_URL` | No | No | `""` | Override the URL prefix for public objects (e.g. CloudFront CDN). | `https://cdn.coterie.com` |
| `GCS_BUCKET` | No | Yes (if `gcs`) | `""` | Google Cloud Storage bucket name. | `coterie-media` |
| `GCS_PROJECT_ID` | No | Yes (if `gcs`) | `""` | GCP project ID. | `coterie-prod` |
| `GCS_CREDENTIALS_JSON` | No | Yes (if `gcs` + no ADC) | `""` | Inline JSON service-account credentials (12-factor friendly). Alternative: set `GOOGLE_APPLICATION_CREDENTIALS` to a file path. | `{"type":"service_account",...}` |
| `FIREBASE_STORAGE_BUCKET` | No | Yes (if `firebase`) | `""` | Firebase Storage bucket name (e.g. `coterie.appspot.com`). | `coterie-prod.appspot.com` |
| `FIREBASE_PROJECT_ID` | No | Yes (if `firebase`) | falls back to `GCS_PROJECT_ID` | Firebase project ID. | `coterie-prod` |
| `FIREBASE_CREDENTIALS_JSON` | No | Yes (if `firebase` + no ADC) | aliases `GCS_CREDENTIALS_JSON` | Inline JSON service-account credentials for Firebase. | `{"type":"service_account",...}` |

---

## 7. Queue / Workers

| Variable | Required | Required in prod | Default | Description | Example |
|---|---|---|---|---|---|
| `REDIS_URL` | No | Yes (at scale) | `""` | Redis connection URL. Blank → in-process workers (fine for low traffic). | `redis://redis:6379` |
| `QUEUE_PROVIDER` | No | No | `memory` | Job-queue backend. One of: `memory`, `redis`, `sqs`, `cloudtasks`. | `redis` |
| `WORKER_MODE` | No | No | `false` | When `"true"`, the process ONLY runs background workers (no HTTP server). Use on the dedicated worker container. | `true` |
| `WORKER_TICK_MS` | No | No | `5000` | Background worker loop tick (ms) — runtime/worker.ts. | `5000` |
| `WORKER_POLL_MS` | No | No | `2000` | Job-queue poll interval (ms) — workers/runner.ts. | `2000` |
| `WORKER_BATCH` | No | No | `50` / `5` (runner.ts) | Max jobs drained per tick. Two defaults exist: runtime/worker.ts uses 50, workers/runner.ts uses 5. | `50` |
| `SHUTDOWN_TIMEOUT_MS` | No | No | `25000` | Graceful shutdown deadline (ms). The runtime waits this long for in-flight work to drain before forcing exit. | `25000` |
| `SQS_QUEUE_URL` | No | Yes (if `QUEUE_PROVIDER=sqs`) | `""` | AWS SQS queue URL. | `https://sqs.us-east-1.amazonaws.com/.../coterie` |
| `AWS_REGION` | No | Yes (if SQS) | falls back to `S3_REGION` | AWS region for SQS. | `us-east-1` |
| `AWS_ACCESS_KEY_ID` | No | No (use IAM role) | `""` | AWS access key for SQS. Blank → SDK default credential chain. | `AKIA...` |
| `AWS_SECRET_ACCESS_KEY` | No | No (use IAM role) | `""` | AWS secret access key for SQS. | `••••` |

---

## 8. Meeting proof (proximity-verification crypto)

| Variable | Required | Required in prod | Default | Description | Example |
|---|---|---|---|---|---|
| `MEETING_PROOF_SECRET` | No | Yes | dev fallback | Secret used to sign meeting proof payloads. Without it, meetings can't be cryptographically verified. Generate with `openssl rand -hex 32`. | `0x...` |
| `MEETING_PROOF_TTL_HOURS` | No | No | `24` | How long a meeting proof remains valid (hours). | `24` |
| `MEETING_MIN_DISTANCE_M` | No | No | `5` | Maximum meters allowed between the two parties' devices for a meeting to count as verified. Spec value: 1. | `1` |
| `MEETING_MIN_DURATION_SEC` | No | No | `60` | Minimum meeting duration (seconds) for verification. Spec value: 180. | `180` |

> **Test override**: `tests/set-env.ts` overrides `MEETING_MIN_DISTANCE_M=1`
> and `MEETING_MIN_DURATION_SEC=180` BEFORE `@/lib/db` is imported, because
> ES module imports are hoisted above inline `process.env` assignments.

---

## 9. Observability

| Variable | Required | Required in prod | Default | Description | Example |
|---|---|---|---|---|---|
| `LOG_LEVEL` | No | Yes (set to `info` or `warn`) | `info` | Log verbosity. One of: `debug`, `info`, `warn`, `error`. NEVER use `debug` in production — it leaks PII + secrets to logs. | `info` |
| `SENTRY_DSN` | No | Recommended | `""` | Sentry DSN for error reporting. Blank = no Sentry. | `https://xxx@sentry.io/123` |

---

## 10. App / runtime

| Variable | Required | Required in prod | Default | Description | Example |
|---|---|---|---|---|---|
| `NODE_ENV` | Yes | Yes (`production`) | `development` | Node runtime mode. `production` enables prod React, disables dev warnings. Next.js requires this to be `production` for `next build`/`next start`. | `production` |
| `PORT` | No | No | `3000` | TCP port the Next.js standalone server listens on. Read by the standalone `server.js`. | `3000` |
| `HOSTNAME` | No | No | `0.0.0.0` | Bind address. `0.0.0.0` in containers (all interfaces), `127.0.0.1` for local-only. | `0.0.0.0` |

---

## Quick reference: required-in-production checklist

```text
DATABASE_URL              postgresql://...  (NOT file:)
NEXTAUTH_SECRET           openssl rand -hex 32
NEXTAUTH_URL              https://app.coterie.com
DEMO_ENVIRONMENT          false
PAYMENT_PROVIDER          payswap
PAYSWAP_API_KEY           (from PaySwap dashboard)
PAYSWAP_API_SECRET        openssl rand -hex 32
PAYSWAP_WEBHOOK_SECRET    openssl rand -hex 32
STORAGE_PROVIDER          s3 | gcs | firebase  (NOT local)
S3_BUCKET / GCS_BUCKET    (storage credentials)
MEETING_PROOF_SECRET      openssl rand -hex 32
LOG_LEVEL                 info
NODE_ENV                  production
```

Optional but recommended: `SENTRY_DSN`, `SMTP_HOST` + `EMAIL_FROM` (for
magic-link auth), `REDIS_URL` + `QUEUE_PROVIDER=redis` (at scale).

---

## Variable discovery

To re-derive this list from the source code (e.g. after adding a new env var):

```bash
grep -rn 'process\.env\.[A-Z_][A-Z0-9_]*' src --include='*.ts' --include='*.tsx' \
  | grep -oP 'process\.env\.[A-Z_][A-Z0-9_]*' \
  | sort -u
```

Update this file AND the corresponding template files
(`.env.example`, `.env.development`, `.env.test`, `.env.staging.example`,
`.env.production.example`) whenever a new env var is introduced.
