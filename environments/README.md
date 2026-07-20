# Coterie — Environment Matrix

Coterie ships with **three** first-class environments. Each one is a self-contained
deployment target with its own database, payment provider, queue, storage and
secret material. The same Next.js 16 codebase runs in all three — the active
target is selected entirely by environment variables (see the per-environment
`.env.*` templates and `.env.example` at the repo root).

| Environment   | URL                       | Database          | Payment provider     | Queue        | Storage    | Demo logins |
| ------------- | ------------------------- | ----------------- | -------------------- | ------------ | ---------- | ----------- |
| `development` | `http://localhost:3000`   | SQLite (local)    | `mock` / `payswap-mock` | In-memory   | Local FS   | ✅ enabled   |
| `staging`     | `https://staging.coterie.app` | PostgreSQL (Neon / Supabase sandbox) | `payswap-sandbox` | Redis (Upstash) | S3 | ✅ enabled (for QA) |
| `production`  | `https://app.coterie.app`  | PostgreSQL (primary + read replica) | `payswap` (production) | Redis cluster | S3 + CDN | ❌ disabled |

---

## Deployment flow

```
        ┌─────────────┐    push    ┌─────────────┐   promote  ┌─────────────┐
        │ development │ ─────────▶ │   staging   │ ─────────▶ │ production  │
        │  (local)    │            │ (preview)   │            │  (live)     │
        └─────────────┘            └─────────────┘            └─────────────┘
         SQLite + mock              Postgres + PaySwap          Postgres + PaySwap
         in-memory queue            sandbox + Redis             production + Redis cluster
```

1. **`development`** — every engineer's laptop. SQLite on disk, the in-memory
   mock payment provider (no network, no real money), in-process workers. Runs
   via `./scripts/setup-dev.sh` or `bun run dev`. Zero configuration required.

2. **`staging`** — a continuously-deployed preview environment that mirrors
   production as closely as possible without touching real money. Uses a
   sandboxed PostgreSQL instance (Neon / Supabase), the **PaySwap sandbox**
   (`PAYSWAP_ENVIRONMENT=sandbox`), Redis (Upstash) for the queue, and S3 for
   media. Deploys to Vercel preview or Cloud Run on every push to `main`.
   `DEMO_ENVIRONMENT=true` so QA can still use demo logins.

3. **`production`** — the live customer-facing deployment. PostgreSQL primary
   + read replica, **PaySwap production** (`PAYSWAP_ENVIRONMENT=production`),
   Redis cluster for the queue + cache, S3 + CDN for media. `DEMO_ENVIRONMENT=false`
   — no demo logins, no dev banner. Deploys only on a tagged release.

---

## Promotion checklist

A change is promoted `development → staging → production`. Each gate has a
checklist — do not promote until every box is ticked.

### `development → staging`

- [ ] `bun run lint` is clean (0 errors, 0 warnings).
- [ ] `npx vitest run` passes (full suite, 92+ tests).
- [ ] `npx playwright test` e2e suite passes locally.
- [ ] Schema changes pushed: `bun run db:push` against a fresh SQLite DB succeeds.
- [ ] Migration script (if any) reviewed + tested against a copy of staging data.
- [ ] New env vars documented in `.env.example` AND `environments/staging/.env.staging`.
- [ ] No secrets committed (run `git diff --cached | grep -iE 'KEY|SECRET|TOKEN'`).
- [ ] PR reviewed + approved by at least one other engineer.
- [ ] CI pipeline green on the PR branch.

### `staging → production`

- [ ] Change has baked on staging for ≥ 24 hours with no P0/P1 incidents.
- [ ] PaySwap sandbox → production parity check: webhook signature scheme,
      idempotency keys, retry/backoff, reconciliation snapshots all verified
      in `docs/PAYSWAP_CERTIFICATION.md`.
- [ ] Database migration tested against a restored production snapshot
      (use `scripts/restore-db.sh` into a scratch DB).
- [ ] Reconciliation job ran clean (no `mismatched` rows in `ReconciliationJob`
      for 24 hours).
- [ ] Error budget intact — Sentry error rate < 0.1% of requests.
- [ ] Load test on staging passed (see `docs/LOAD-TESTING.md`).
- [ ] Rollback plan documented (Prisma migration down + provider config revert).
- [ ] On-call engineer briefed; release window scheduled.
- [ ] `DEMO_ENVIRONMENT=false` confirmed in `environments/production/.env.production`.
- [ ] Post-deploy smoke test checklist ready (deposit, withdraw, transfer,
      webhook, reconciliation).

---

## Per-environment documentation

Each subdirectory contains a detailed README and (where applicable) a `.env.*`
template:

- [`development/README.md`](./development/README.md) — local dev environment.
- [`staging/README.md`](./staging/README.md) + [`staging/.env.staging`](./staging/.env.staging) — staging.
- [`production/README.md`](./production/README.md) + [`production/.env.production`](./production/.env.production) — production.

The root-level templates (`.env.development`, `.env.staging.example`,
`.env.production.example`, `.env.test`) remain the canonical 12-factor source
of truth — the per-environment files in this directory are **expanded
references** that document the intent of each variable and the relationship
between environments, and are safe to copy verbatim into a new deployment.

---

## Secret management

| Secret                    | dev            | staging                          | production                              |
| ------------------------- | -------------- | -------------------------------- | --------------------------------------- |
| `NEXTAUTH_SECRET`         | auto-generated | `STAGING_SECRET_REPLACE_ME`      | rotated quarterly via secret manager    |
| `PAYSWAP_API_KEY`         | (not set)      | sandbox key from PaySwap         | production key from PaySwap (restricted)|
| `PAYSWAP_API_SECRET`      | (not set)      | sandbox HMAC secret              | production HMAC secret                  |
| `PAYSWAP_WEBHOOK_SECRET`  | (not set)      | sandbox webhook secret           | production webhook secret               |
| `DATABASE_URL`            | `file:./db/custom.db` | sandbox Postgres URL      | primary + pooled replica URLs           |
| `REDIS_URL`               | (not set)      | Upstash Redis URL                | Redis cluster URL                       |
| `S3_*` / storage creds    | (not set)      | staging bucket creds             | production bucket + CDN creds           |
| `MTN_MOMO_*` / `HUBTEL_*` | (not set)      | sandbox MNO creds                | production MNO creds                    |

**Never** copy a production secret into staging or development. Staging
secrets may be shared among the QA team; production secrets are issued to
individuals via the secret manager and rotated on role change.

---

## See also

- [`docs/ENVIRONMENT.md`](../docs/ENVIRONMENT.md) — full env-var reference table.
- [`docs/CI-CD.md`](../docs/CI-CD.md) — pipeline + release flow.
- [`docs/PAYSWAP_CERTIFICATION.md`](../docs/PAYSWAP_CERTIFICATION.md) — PaySwap
  integration certification scenarios.
- [`docs/DISASTER-RECOVERY.md`](../docs/DISASTER-RECOVERY.md) — backup / restore
  runbooks.
- [`DEPLOYMENT.md`](../DEPLOYMENT.md) — deployment architecture overview.
