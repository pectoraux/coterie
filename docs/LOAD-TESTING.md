# Coterie — load testing

This document covers how to load-test the Coterie platform, what
bottlenecks to expect at each user tier, and how to scale past them.

The load-test script lives at [`tests/load/load-test.ts`](../tests/load/load-test.ts).

---

## 1. Running the load test

### Prerequisites

- A running Coterie instance (local dev, staging, or production).
- The demo seed applied (`bun run db:seed`) — the test logs in as
  `you@coterie.app / demo1234` by default.
- Node 20+ (for built-in `fetch`).

### Quick start

```bash
# 100 users against the local dev server (default):
bun run load:test

# 1000 users against staging:
TARGET=https://staging.coterie.app USERS=1000 bun run load:test

# 10000 users with a 2-minute ramp:
TARGET=https://staging.coterie.app USERS=10000 RAMP_SEC=120 bun run load:test
```

### Configuration

| Env var       | Default                    | Description |
| ------------- | -------------------------- | ----------- |
| `TARGET`      | `http://localhost:3000`    | Base URL of the instance under test |
| `USERS`       | `100`                      | Number of concurrent virtual users |
| `RAMP_SEC`    | `30`                       | Seconds to spread user spawn over |
| `HOLD_SEC`    | `60`                       | Seconds to wait for all users to finish |
| `TEST_EMAIL`  | `you@coterie.app`          | Login email (from demo seed) |
| `TEST_PASSWORD` | `demo1234`               | Login password |
| `REPORT_OUT`  | `./reports/load-test-<ts>.json` | Path to the JSON report |

### Output

The script prints a per-step latency table to stdout + saves a full
JSON report to `REPORT_OUT`:

```
--------------------------------------------------------------------------------
step                     count      p50      p95      p99  errors
--------------------------------------------------------------------------------
config                       100     12ms     45ms     78ms       0
discovery.list               100     85ms    240ms    410ms       0
health                       100      8ms     22ms     34ms       0
login                        100    120ms    320ms    580ms       0
me                           100     45ms    110ms    180ms       0
partnerships                 100     65ms    180ms    290ms       0
readiness                    100      7ms     18ms     28ms       0
wallet                       100     52ms    140ms    230ms       0
warmup.homepage              100     95ms    280ms    450ms       0
--------------------------------------------------------------------------------
Total: 900 requests, 0 errors (0.00%), 12.5 rps, 72.1s

[load-test] ✅ within performance budget
```

### Budget

The test exits with code 1 if any step exceeds:

| Metric                  | Budget   |
| ----------------------- | -------- |
| p95 latency             | 2500ms   |
| Error rate              | 1%       |

These match the performance budget in
[`docs/PERFORMANCE.md`](./PERFORMANCE.md).

---

## 2. For higher scale, switch to k6 / Artillery

The bundled script uses Node's `fetch` — fine for ≤1k users, but
Node's per-connection overhead makes it inefficient at 10k+ users.
For higher scale, use a dedicated load-testing tool:

### k6

```bash
# Install k6 (one-time):
brew install k6  # macOS
# or: https://k6.io/docs/getting-started/installation/

# Run the k6 script (TODO: tests/load/load-test.k6.js):
k6 run --vus 1000 --duration 5m tests/load/load-test.k6.js
```

### Artillery

```bash
npm install -g artillery
artillery run tests/load/load-test.yml
```

The k6 / Artillery scripts will be added as a follow-up — the
bundled Node script is sufficient for regression testing in CI.

---

## 3. Expected bottlenecks by user tier

### 100 users — everything fits on one box

- **Single Next.js process** handles 100 concurrent users with ease.
- **SQLite** (dev) starts to show lock contention at ~50 rps — switch
  to Postgres for accurate production numbers.
- **Memory** <500 MB.
- No scaling needed.

### 1K users — first scaling wall

- **DB connection pool** saturates if `connection_limit` is too low.
  Set `?connection_limit=10` and add PgBouncer.
- **Redis connections** — `ioredis` opens 1 connection per Prisma
  Client instance; with 4 Node processes you're at 4 connections.
  Fine for 1k users.
- **PaySwitch rate limits** — if the test triggers real deposits /
  withdrawals, you'll hit PaySwitch's per-API-key rate limit. Use
  the mock provider for load tests (`PAYMENT_PROVIDER=payswap-mock`).
- **Worker backlog** — notifications + outbox events accumulate.
  Increase `WORKER_BATCH` or run a dedicated worker process.
- **Action**: add 1-2 more app instances behind a load balancer.

### 10K users — real infrastructure

- **Postgres** needs its own machine (or a managed instance — RDS /
  Cloud SQL). `max_connections=100` minimum; PgBouncer in front.
- **Redis** needs its own machine. `maxclients=10000`.
- **Storage** (S3/GCS) — request rate may hit per-prefix limits.
  Use prefix sharding (e.g. `profiles/{userId}/{...}` already
  distributes well).
- **CDN** — front the app with CloudFront/Cloudflare. Origin should
  see <10% of traffic.
- **Workers** — run 3-5 dedicated worker processes (separate from
  the web tier). Each drains a portion of the queue.
- **Action**: scale to 5-10 app instances + 3-5 worker instances +
  dedicated Postgres + Redis.

### 100K users — multi-region

- **Multi-region Postgres** — read replicas in each region; writes
  go to a single primary (eventual consistency for reads).
- **Multi-region Redis** — Redis Cluster or per-region Redis with
  cache invalidation via pub/sub.
- **CDN with origin shield** — CloudFront Origin Shield or
  Cloudflare Tiered Cache to keep origin request rate low.
- **Workers** — 20-50 instances. Consider a managed queue (SQS) for
  cross-region durability.
- **PaySwap** — negotiate a higher rate limit + dedicated support.
- **Action**: deploy to 2-3 regions + active-active or active-passive
  failover.

### 1M users — bespoke architecture

- **Database sharding** by user ID (e.g. `user_id % 16` → shard).
- **Citus** (Postgres extension) for distributed queries.
- **Multi-region active-active** with conflict resolution
  (CRDTs or last-write-wins per entity).
- **Object storage** with cross-region replication + per-region CDN.
- **Workers** — Kubernetes Autoscaling on queue depth.
- **Custom payment orchestration** — PaySwitch may not be sufficient;
  consider direct integrations with multiple blockchains.
- **Action**: hire a dedicated infrastructure team.

---

## 4. What to scale at each tier (summary)

| Tier  | App instances | Workers | Postgres       | Redis          | CDN |
| ----- | ------------- | ------- | -------------- | -------------- | --- |
| 100   | 1             | 1 (in-process) | SQLite | in-memory      | —   |
| 1K    | 2-3           | 1-2     | Postgres (small) | Redis (small) | optional |
| 10K   | 5-10          | 3-5     | Postgres (medium) | Redis (medium) | yes |
| 100K  | 20-50         | 20-50   | Postgres (large + read replicas) | Redis Cluster | yes + origin shield |
| 1M    | 100+          | 100+    | Sharded Postgres | Multi-region Redis Cluster | multi-region |

---

## 5. Interpreting results

### Latency

- **p50** — half of requests are this fast or faster. Should be well
  under the budget.
- **p95** — the budget metric. 5% of requests are slower than this.
- **p99** — tail latency. Often dominated by GC pauses, cold cache,
  or queue contention. Less critical than p95 for user experience.

### Error rate

- `5xx` errors are server-side failures — investigate immediately.
- `4xx` errors in a load test usually mean the test is misconfigured
  (wrong CSRF token, expired session). The bundled script doesn't
  handle CSRF properly, so login will return 4xx — that's expected.
- Network errors (`status: 0`) mean the request never reached the
  server — check DNS, firewall, or connection limits.

### Throughput

- `rps` = total requests / duration. Compare against the expected
  ceiling: a single Node process handles ~500-1000 rps for cached
  reads, ~50-100 rps for uncached DB-backed writes.

---

## 6. CI integration

Run a smoke load test on every PR (10 users, 30 seconds) + a full
load test on every release tag (100 users, 5 minutes):

```yaml
# .github/workflows/load-test.yml (TODO — not yet wired)
- name: Smoke load test
  run: bun run load:test
  env:
    TARGET: https://staging.coterie.app
    USERS: 10
    RAMP_SEC: 5
    HOLD_SEC: 30
```

Fail the build if any step exceeds the budget. Investigate
regressions before they reach production.
