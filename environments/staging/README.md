# Staging environment

The `staging` environment is a continuously-deployed preview that mirrors
production as closely as possible **without touching real money**. It uses a
sandboxed PostgreSQL instance, the **PaySwap sandbox** (`PAYSWAP_ENVIRONMENT=sandbox`),
Redis for the queue + cache, and S3 for media. Every push to `main` deploys
here automatically.

- **URL**: `https://staging.coterie.app`
- **Demo logins**: enabled (`DEMO_ENVIRONMENT=true`) — QA can use demo accounts to test flows without onboarding real users.
- **Database**: PostgreSQL (Neon / Supabase sandbox)
- **Payment provider**: PaySwap sandbox (`PAYSWAP_ENVIRONMENT=sandbox`)
- **Queue / cache**: Redis (Upstash)
- **Storage**: S3 (dedicated staging bucket)
- **Deploy target**: Vercel preview or Cloud Run

---

## Provisioning

### Database (PostgreSQL sandbox)

Use a sandboxed PostgreSQL instance from Neon or Supabase. The connection
string goes in `DATABASE_URL`:

```
DATABASE_URL="postgresql://user:pass@staging-db:5432/coterie?schema=public"
```

For Prisma + PgBouncer compatibility, append
`?pgbouncer=true&connection_limit=1` to the pooled URL. Use the **direct**
(non-pooled) URL for `prisma migrate deploy`.

Push the schema on first deploy:

```bash
DATABASE_URL="postgresql://..." bunx prisma migrate deploy
DATABASE_URL="postgresql://..." bunx prisma db push --accept-data-loss
```

### PaySwap sandbox

1. Provision a sandbox account at `https://sandbox.payswap.io`.
2. Generate an API key + webhook secret in the PaySwap dashboard.
3. Configure the webhook endpoint to `https://staging.coterie.app/api/webhooks/payswap`.
4. Set the env vars (see `.env.staging`):

```
PAYSWAP_ENVIRONMENT="sandbox"
PAYSWAP_API_URL="https://sandbox-api.payswap.io"
PAYSWAP_API_KEY="staging-key-from-payswap"
PAYSWAP_WEBHOOK_SECRET="staging-webhook-secret"
```

The PaySwap sandbox uses the same signing scheme as production
(`HMAC-SHA256(timestamp + rawBody, secret)` with a 5-minute freshness
window) — see `docs/PAYSWAP_CERTIFICATION.md` for the full scenario list.

### Redis (Upstash)

Provision a Redis database at Upstash (serverless, free tier is fine for
staging). The connection string goes in `REDIS_URL`:

```
REDIS_URL="redis://staging-redis:6379"
```

Set `QUEUE_PROVIDER="redis"` so the outbox dispatcher + scheduled workers
use Redis-backed locks + queues (avoiding duplicate dispatch across
multiple replicas).

### S3 storage

Create a dedicated staging bucket (e.g. `coterie-staging-media`). Set:

```
STORAGE_PROVIDER="s3"
S3_BUCKET="coterie-staging-media"
S3_REGION="us-east-1"
S3_ACCESS_KEY_ID="..."
S3_SECRET_ACCESS_KEY="..."
```

Use a separate IAM user / credentials from production. The staging bucket
should have a lifecycle policy that transitions objects to Glacier after 30
days (to keep costs low) and a bucket policy that blocks public read
access (signed URLs only).

---

## Deploy

### Vercel preview

The simplest path — connect the repo to Vercel, set the env vars in the
Vercel dashboard, and every push to `main` deploys to
`https://staging.coterie.app`. Vercel handles build + CDN + TLS
automatically.

Required Vercel settings:

- **Framework preset**: Next.js
- **Build command**: `bun run build` (or `next build`)
- **Output directory**: `.next`
- **Install command**: `bun install`
- **Node version**: 20.x

### Cloud Run

For self-hosted deployments, use the included `Dockerfile` + `cloudbuild.yaml`:

```bash
gcloud builds submit --config cloudbuild.yaml \
  --substitutions=_ENV=staging,_REGION=us-central1
```

The Cloud Run service runs the Next.js standalone server on port 3000. Set
the env vars via `gcloud run services update --set-env-vars`. Front it with
Cloud Load Balancing + Cloud CDN for the `staging.coterie.app` hostname +
TLS.

### Worker process

In addition to the web server, run a dedicated worker container with
`WORKER_MODE="true"` — this process ONLY runs the background worker loop
(outbox dispatcher, scheduled jobs, queue consumer) and does NOT serve
HTTP. Scale it independently of the web server.

---

## Environment variables

See [`.env.staging`](./.env.staging) for the full template. Every secret is
a placeholder — copy the file to `.env.staging.local` (or set them in the
Vercel / Cloud Run dashboard) and fill in real values.

Key differences from development:

| Variable                | dev                        | staging                                              |
| ----------------------- | -------------------------- | ---------------------------------------------------- |
| `DATABASE_URL`          | `file:./db/custom.db`      | `postgresql://...` (sandbox)                         |
| `PAYMENT_PROVIDER`      | `mock`                     | `payswap` (resolves to `payswap-sandbox` via env)    |
| `PAYSWAP_ENVIRONMENT`   | (unset)                    | `sandbox`                                            |
| `PAYSWAP_API_URL`       | (unset)                    | `https://sandbox-api.payswap.io`                     |
| `PAYSWAP_API_KEY`       | (unset)                    | sandbox key                                          |
| `PAYSWAP_WEBHOOK_SECRET`| (unset)                    | sandbox webhook secret                               |
| `STORAGE_PROVIDER`      | `local`                    | `s3`                                                 |
| `REDIS_URL`             | (unset)                    | `redis://staging-redis:6379`                         |
| `QUEUE_PROVIDER`        | `memory`                   | `redis`                                              |
| `LOG_LEVEL`             | `info`                     | `debug` (staging surfaces more detail for QA)        |
| `SENTRY_DSN`            | (unset)                    | Sentry project DSN (staging environment)             |

`DEMO_ENVIRONMENT="true"` is kept on staging so QA can use demo logins for
fast iteration. Production sets it to `"false"`.

---

## Verification

After deploying to staging, run the PaySwap certification suite
(see `docs/PAYSWAP_CERTIFICATION.md`) to confirm:

1. Wallet creation → PaySwap wallet generated → balance synced (0.00).
2. Deposit (card) → webhook → ledger + balance.
3. Deposit (mobile money, MTN) → webhook → ledger + balance.
4. Withdrawal → webhook → ledger debited.
5. Duplicate webhook → idempotent (no double-credit).
6. Payment failure → ledger rolled back.
7. Invalid signature → 401.
8. Reconciliation → matched when balances agree.
9. Reconciliation mismatch → admin notification.

The automated tests (`tests/payswap-certification.test.ts`) cover the same
scenarios against `payswap-mock` — they run in CI on every push. The manual
suite on staging confirms the real PaySwap sandbox behaves identically.

---

## See also

- [Development environment](../development/README.md)
- [Production environment](../production/README.md)
- [Environment overview](../README.md)
- [`docs/PAYSWAP_CERTIFICATION.md`](../../docs/PAYSWAP_CERTIFICATION.md)
- [`docs/ENVIRONMENT.md`](../../docs/ENVIRONMENT.md)
- [`.env.staging`](./.env.staging)
