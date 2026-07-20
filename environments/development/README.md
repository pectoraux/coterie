# Development environment

The `development` environment is what every engineer runs on their laptop. It is
**zero-config**: clone the repo, run `./scripts/setup-dev.sh` (or `bun run dev`),
and the app boots against a local SQLite database with the in-memory mock
payment provider. No external services, no real money, no network calls to
PaySwap.

- **URL**: `http://localhost:3000` (Next.js dev server, port 3000)
- **Demo logins**: enabled (`DEMO_ENVIRONMENT=true`) — `you@coterie.app` / `demo1234`
- **Database**: SQLite, file `./db/custom.db`
- **Payment provider**: `mock` (default) or `payswap-mock` (PaySwap-style flow without network)
- **Queue / cache**: in-memory (process-scoped)
- **Storage**: local filesystem (`./storage/`)
- **Workers**: in-process (the Next.js dev server runs the background worker loop on a timer)

---

## Quick start

```bash
# Option A — zero-config setup (copies .env, generates NEXTAUTH_SECRET,
# pushes the SQLite schema, runs the demo seed, starts the dev server).
./scripts/setup-dev.sh

# Option B — manual.
cp .env.example .env
# Generate NEXTAUTH_SECRET:
openssl rand -hex 32  # paste into .env
# Push the SQLite schema:
bun run db:push
# Run the demo seed:
bun run seed
# Start the dev server:
bun run dev
```

The app is then live at `http://localhost:3000`. The Preview Panel in the
sandbox UI also proxies this port — you do NOT need to open localhost directly.

---

## Database

- **Engine**: SQLite (file-based, zero-ops).
- **URL**: `DATABASE_URL="file:./db/custom.db"`.
- **Schema**: defined in `prisma/schema.prisma`, pushed via `bun run db:push`
  (NOT `prisma migrate` — dev uses `db push` for fast iteration; migrations
  are reserved for staging / production where data preservation matters).
- **Location**: `./db/custom.db` (gitignored). The file is created on first
  `db push`; delete it + re-push to reset.
- **WAL mode**: enabled by default (Prisma sets `journal_mode=WAL` on
  connection). Sidecar files `custom.db-wal` and `custom.db-shm` may appear
  next to the DB — they are normal and gitignored.

### Resetting the dev database

```bash
rm db/custom.db db/custom.db-wal db/custom.db-shm 2>/dev/null
bun run db:push
bun run seed
```

### Test database

Tests run against a separate SQLite file `./db/test.db` (configured in
`tests/set-env.ts`). The test DB is wiped + re-pushed on every `vitest run`
(see `tests/global-setup.ts`) — never point `DATABASE_URL` at `test.db` from
your `.env` or you'll lose data on every test run.

---

## Payment provider

Two providers are available in dev — both are in-memory and require no network:

| `PAYMENT_PROVIDER` | Class                       | Behaviour                                                                                          |
| ------------------ | --------------------------- | -------------------------------------------------------------------------------------------------- |
| `mock` (default)   | `MockBlockchainPaymentProvider` | Synchronous mint/burn. Fastest path; used by the existing test suite.                              |
| `payswap-mock`     | `PaySwapMockProvider`        | PaySwap-style flow: `chargeFiat` / `payoutFiat` with a 500ms simulated webhook delay. Enforces the no-mint/no-burn boundary. |

To exercise the PaySwap-style flow locally:

```bash
# In .env
PAYMENT_PROVIDER="payswap-mock"
```

The `payswap` (production) and `payswap-sandbox` providers are **not
registered** in dev — `isPaySwapConfigured()` returns `false` because
`PAYSWAP_API_KEY` / `PAYSWAP_API_URL` are unset. The registry logs a warning
and falls back to `mock`. See `src/lib/payment/registry.ts` for details.

---

## Queue / cache

`QUEUE_PROVIDER="memory"` (default) — the outbox dispatcher and scheduled
workers run in-process via `setInterval` (see `src/lib/runtime/worker.ts`).
No Redis required.

`REDIS_URL` is empty in dev. The `redis/*` modules (`src/lib/redis/`) detect
the empty URL and degrade gracefully to in-memory equivalents
(`memory-queue.ts`, local cache, local rate-limiter) so the app keeps working.

---

## Storage

`STORAGE_PROVIDER="local"` (default) — media uploads land in `./storage/`
(served via the `/storage/[...path]` route). The directory is gitignored.

To exercise S3 / GCS / Firebase storage locally, set the relevant env vars
and switch `STORAGE_PROVIDER`. See `src/lib/storage/registry.ts` for the
provider matrix.

---

## Workers

Workers run **in-process** in dev — the Next.js dev server starts a
`setInterval`-based worker loop on boot (see `src/lib/runtime/worker.ts`).
The loop ticks every `WORKER_TICK_MS` (default 5s) and drains the outbox,
runs scheduled jobs, and processes the queue.

There is no separate worker process to start in dev. In staging / production,
set `WORKER_MODE=true` on a dedicated worker container to run the same loop
without the web server.

---

## Demo logins

`DEMO_ENVIRONMENT="true"` (default) — enables the demo accounts listed in
`src/lib/auth/demo-accounts.ts`:

| Email                  | Password   | Role            |
| ---------------------- | ---------- | --------------- |
| `you@coterie.app`      | `demo1234` | USER            |
| `admin@coterie.app`    | `demo1234` | ADMIN           |
| `super@coterie.app`    | `demo1234` | SUPER_ADMIN     |
| `verified@coterie.app` | `demo1234` | VERIFIED_USER   |

Set `DEMO_ENVIRONMENT="false"` to disable demo logins (matches staging /
production behaviour).

---

## Useful commands

```bash
bun run dev          # start the dev server (Next.js, port 3000)
bun run lint         # ESLint — must be clean before every PR
bun run db:push      # push the Prisma schema to the dev SQLite DB
bun run seed         # run the demo seed (seed/index.ts)
npx vitest run       # run the full test suite (92+ tests)
npx vitest watch     # run tests in watch mode
npx playwright test  # run e2e tests (Playwright)
bun run typecheck    # tsc --noEmit (type-check without emitting)
tail -f dev.log      # follow the dev server log
```

---

## See also

- [Staging environment](../staging/README.md)
- [Production environment](../production/README.md)
- [Environment overview](../README.md)
- [`docs/ENVIRONMENT.md`](../../docs/ENVIRONMENT.md) — full env-var reference
- [`.env.example`](../../.env.example) — root-level env template
