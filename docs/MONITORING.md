# Coterie — Monitoring Guide

This document describes the metrics catalog, the Prometheus + Grafana
setup, and the alert thresholds for the Coterie platform.

> **See also:** [`docs/ENVIRONMENT.md`](./ENVIRONMENT.md) for the full
> env var reference, [`docs/dashboards/coterie-overview.json`](./dashboards/coterie-overview.json)
> for the importable Grafana dashboard, [`docs/CI-CD.md`](./CI-CD.md)
> for the deploy pipeline.

---

## 1. Architecture

```
┌───────────────┐   scrape    ┌──────────────┐   query    ┌──────────┐
│  Coterie app  │ ──────────► │  Prometheus  │ ─────────► │  Grafana │
│  /api/metrics │  15s        │  + Alertmgr  │            │ dashboard│
└───────────────┘             └──────────────┘            └──────────┘
        │
        │  OTLP / Jaeger
        ▼
┌──────────────────────────┐
│  OpenTelemetry Collector │ ──► Jaeger / Tempo / Datadog / New Relic
└──────────────────────────┘
```

* **Metrics** — in-process registry in `src/lib/observability/metrics.ts`,
  exposed at `GET /api/metrics` in Prometheus exposition format.
* **Traces** — OpenTelemetry SDK bootstrapped by `src/instrumentation.ts`
  → `setupOpenTelemetry()` in `src/lib/observability/otel.ts`. Every
  request + worker job + payment operation is wrapped in a span.
* **Logs** — structured JSON via `src/lib/observability/logger.ts`. Every
  log line carries `requestId` + `correlationId` (matching the trace ID
  stamped on the HTTP response as `X-Trace-Id`).

---

## 2. Metrics catalog

All business metrics use the `coterie_*` prefix. The catalog is the
single source of truth — see `BUSINESS_METRICS` in
`src/lib/observability/metrics.ts`.

### 2.1 Counters

| Metric | Labels | Description |
|---|---|---|
| `coterie_registrations_total` | `source` | User registrations by acquisition source. |
| `coterie_applications_total` | `state` | Partnership applications by terminal state (`accepted` / `rejected` / `failed`). |
| `coterie_revenue_total` | `currency` | Revenue recognised (holder→owner transfer amount). |
| `coterie_deposits_total` | `method`, `currency` | Successful deposits. |
| `coterie_withdrawals_total` | `method`, `currency` | Successful withdrawals. |
| `coterie_payment_failures_total` | `reason` | Payment failures by reason code. |
| `coterie_meetings_verified_total` | — | Meetings verified successfully. |
| `coterie_meetings_failed_total` | `reason` | Meetings that failed verification. |
| `coterie_lottery_participation_total` | — | Lottery ticket purchases. |
| `coterie_verification_requests_total` | `category`, `state` | Verification requests. |
| `coterie_worker_failures_total` | `worker` | Worker job failures by worker name. |
| `coterie_api_requests_total` | `route`, `method`, `status` | API requests (mirrors `http_requests_total`). |
| `coterie_webhook_failures_total` | `provider`, `eventType` | Webhook processing failures. |

### 2.2 Gauges

| Metric | Labels | Description |
|---|---|---|
| `coterie_partnerships_active` | — | Currently active partnerships. |
| `coterie_recommendation_ctr` | — | Recommendation click-through rate (rolling 24h). |
| `coterie_queue_length` | `queue` | Current queue length. |

### 2.3 Histograms

| Metric | Labels | Buckets | Description |
|---|---|---|---|
| `coterie_api_latency_ms` | `route`, `method`, `status` | `5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000` | API request latency. |
| `coterie_db_latency_ms` | `operation` | same | Database query latency. |
| `coterie_redis_latency_ms` | `operation` | same | Redis operation latency. |

### 2.4 Generic HTTP metrics (legacy)

The registry also emits:

| Metric | Labels | Description |
|---|---|---|
| `http_requests_total` | `method`, `route`, `status` | All HTTP requests. |
| `http_request_duration_ms` | `method`, `route` | Request duration histogram. |

These are kept for backwards compatibility with dashboards that
predate the `coterie_*` catalog.

---

## 3. Prometheus setup

### 3.1 Scrape config

Add the Coterie app to your `prometheus.yml`:

```yaml
scrape_configs:
  - job_name: 'coterie'
    scrape_interval: 15s
    scrape_timeout: 10s
    metrics_path: /api/metrics
    static_configs:
      - targets: ['coterie.internal:3000']
        labels:
          environment: 'production'
```

For a Kubernetes deployment, replace `static_configs` with a
`kubernetes_sd_configs` discovery that finds pods labeled
`app=coterie`.

### 3.2 Verify the scrape

After reloading Prometheus:

```bash
# From the Prometheus host:
curl http://coterie.internal:3000/api/metrics | head -20

# In Prometheus UI:
up{job="coterie"}  # should be 1
```

The `/api/metrics` endpoint is **unauthenticated** — restrict access
at the network layer (ingress allow-list, mTLS, sidecar, etc.).

---

## 4. Grafana setup

### 4.1 Add the Prometheus data source

1. **Connections → Data sources → Add data source → Prometheus**.
2. URL: `http://prometheus:9090` (or your Prom host).
3. Save & Test.

### 4.2 Import the dashboard

1. **Dashboards → New → Import**.
2. Upload `docs/dashboards/coterie-overview.json` (or paste its contents).
3. Select the Prometheus data source from step 1.
4. Save.

The dashboard has 8 panels:

| # | Panel | Type | Source metric |
|---|---|---|---|
| 1 | API Latency (p50 / p95 / p99) | time series | `coterie_api_latency_ms` |
| 2 | 5xx Error Rate | gauge | `coterie_api_requests_total{status=~"5.."}` |
| 3 | Active Partnerships | time series | `coterie_partnerships_active` |
| 4 | Revenue (1h) | bar chart | `coterie_revenue_total` |
| 5 | Queue Depth | bar gauge | `coterie_queue_length` |
| 6 | Worker Failures (per minute) | time series | `coterie_worker_failures_total` |
| 7 | DB + Redis Latency (p95) | time series | `coterie_db_latency_ms`, `coterie_redis_latency_ms` |
| 8 | Webhook Failures (per minute) | time series | `coterie_webhook_failures_total` |

Refresh interval: 30s. Default time range: last 6h.

---

## 5. Alert thresholds

| Metric | Warning | Critical | Action |
|---|---|---|---|
| API latency p95 | > 500ms | > 2000ms | Investigate slow routes; check DB + Redis panels. |
| Error rate (5xx) | > 1% | > 5% | Check logs (`requestId` from `X-Trace-Id`) + traces. |
| Payment failures | > 5/min | > 20/min | Check PaySwap status page + webhook signature. |
| Queue depth | > 1000 | > 10000 | Scale workers (`WORKER_MODE=true` replicas). |
| Worker failures | > 10/min | > 50/min | Check worker logs + dead-letter queue. |
| DB latency p95 | > 100ms | > 500ms | Check slow queries; consider adding indexes. |
| Redis latency p95 | > 10ms | > 50ms | Check Redis health; consider scaling up. |
| Webhook failures | > 5/min | > 20/min | Check PaySwap status + signature secrets. |

### 5.1 Example Alertmanager rules

```yaml
groups:
  - name: coterie
    rules:
      - alert: CoterieHighApiLatency
        expr: histogram_quantile(0.95, sum by (le) (rate(coterie_api_latency_ms_bucket[5m]))) > 2000
        for: 10m
        labels: { severity: critical }
        annotations:
          summary: "Coterie API p95 latency > 2s"
          description: "p95 latency is {{ $value }}ms for the last 10 minutes."

      - alert: CoterieHighErrorRate
        expr: 100 * sum(rate(coterie_api_requests_total{status=~"5.."}[5m])) / clamp_min(sum(rate(coterie_api_requests_total[5m])), 1) > 5
        for: 5m
        labels: { severity: critical }
        annotations:
          summary: "Coterie 5xx error rate > 5%"
          description: "Error rate is {{ $value }}%."

      - alert: CoteriePaymentFailures
        expr: sum(rate(coterie_payment_failures_total[1m])) * 60 > 20
        for: 5m
        labels: { severity: critical }
        annotations:
          summary: "Coterie payment failures > 20/min"
          description: "Check PaySwap status + webhook signature."

      - alert: CoterieQueueDepth
        expr: sum(coterie_queue_length) > 10000
        for: 10m
        labels: { severity: critical }
        annotations:
          summary: "Coterie queue depth > 10000"
          description: "Scale workers."

      - alert: CoterieWorkerFailures
        expr: sum(rate(coterie_worker_failures_total[1m])) * 60 > 50
        for: 5m
        labels: { severity: critical }
        annotations:
          summary: "Coterie worker failures > 50/min"
          description: "Check worker logs + DLQ."

      - alert: CoterieWebhookFailures
        expr: sum(rate(coterie_webhook_failures_total[1m])) * 60 > 20
        for: 5m
        labels: { severity: critical }
        annotations:
          summary: "Coterie webhook failures > 20/min"
          description: "Check PaySwap + signature secret."
```

---

## 6. Distributed tracing

### 6.1 Enabling trace export

Set **one** of these env vars (see `.env.example`):

```bash
# Modern — OTLP/HTTP (recommended). Works with Jaeger 1.35+,
# Grafana Tempo/Alloy, Datadog Agent, New Relic OTel, Honeycomb.
OTEL_EXPORTER_OTLP_ENDPOINT="http://otel-collector:4318"

# Legacy — Jaeger Thrift over HTTP (Jaeger < 1.35).
OTEL_EXPORTER_JAEGER_URL="http://jaeger:14268/api/traces"

# Leave both blank in dev → ConsoleSpanExporter (pretty-prints spans).
```

### 6.2 What gets traced

Every span carries:

* **Resource attributes** — `service.name=coterie`, `service.version`,
  `deployment.environment`.
* **Auto-instrumentation** — http, https, fs (opt-in), net, dns, pg
  (Prisma), ioredis, express (if present). Each `fetch()` call to
  PaySwap becomes a child span.
* **Custom spans** — added at the entry points of:

| Span name | Source | Attributes |
|---|---|---|
| `wallet.deposit` | `wallet-service.ts` | `userId`, `amount`, `currency`, `method` |
| `wallet.withdraw` | `wallet-service.ts` | `userId`, `amount`, `currency`, `method` |
| `wallet.transfer` | `wallet-service.ts` | `fromUserId`, `toUserId`, `amount`, `currency`, `purpose` |
| `payswap.{method}` | `payswap/client.ts` | `endpoint`, `method`, `environment`, `statusCode`, `durationMs` |
| `subscription.activatePartnership` | `subscription-engine.ts` | `applicationId`, `actorId` |
| `subscription.processCycle` | `subscription-engine.ts` | `cycleId`, `actorId` |
| `recommendation.recommend` | `recommendation-engine.ts` | `userId`, `resultCount`, `totalCount`, `durationMs` |
| `meeting.submitProof` | `meeting-service.ts` | `meetingId`, `actorId` |
| `worker.{jobType}` | `workers/runner.ts` | `jobId`, `jobType`, `attempt`, `maxAttempts` |
| `eventBus.dispatchPending` | `events/bus.ts` | `batchLimit`, `processed` |

### 6.3 Correlating logs + traces

Every HTTP response carries three headers:

* `X-Trace-Id` — the OTel trace ID (or the request ID when OTel is off).
* `X-Request-Id` — the request ID (from `x-request-id` header or generated).
* `X-Correlation-Id` — the correlation ID (chains across services).

The structured logger stamps every log line with `requestId` +
`correlationId`, so you can pivot from a trace to logs by grepping for
the trace ID.

### 6.4 Backend setup quick-start

**Jaeger** (all-in-one, local dev):

```bash
docker run -d --name jaeger \
  -p 4318:4318 \
  -p 16686:16686 \
  jaegertracing/all-in-one:1.55
# Then set OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

**Grafana Tempo** (production-grade, scales horizontally):

```bash
docker run -d --name tempo \
  -p 4318:4318 \
  grafana/tempo:latest \
  -config.file=/etc/tempo.yaml
```

**Datadog Agent** — set `OTEL_EXPORTER_OTLP_ENDPOINT=http://datadog-agent:4318`
and `OTEL_EXPORTER_OTLP_HEADERS="DD-API-KEY=<your-key>"`.

**New Relic OTel** — set
`OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp.nr-data.net` and
`OTEL_EXPORTER_OTLP_HEADERS="api-key=<your-key>,license-key=<your-license>"`.

---

## 7. Operational runbooks

### 7.1 API latency spike

1. Open the Grafana dashboard → **API Latency** panel. Identify which
   percentile is spiking (p50 = broad slowdown, p99 = tail latency).
2. Split by route: add `sum by (route) (histogram_quantile(0.95, ...))`
   to the panel query.
3. Cross-reference the **DB + Redis Latency** panel — if DB p95 is
   high, suspect slow queries; check Prisma logs.
4. Open Jaeger → filter by `service.name=coterie` + high-duration
   spans. The trace waterfall shows exactly which downstream call is
   slow.

### 7.2 Payment failure storm

1. Check `coterie_payment_failures_total{reason="..."}` — the `reason`
   label tells you whether it's `INSUFFICIENT_FUNDS`, `WALLET_NOT_FOUND`,
   `PAYSWAP_API_ERROR`, `PAYSWAP_NETWORK_ERROR`, etc.
2. If `PAYSWAP_API_ERROR` or `PAYSWAP_NETWORK_ERROR` — check the
   PaySwap status page + recent PaySwap spans in Jaeger.
3. If `INSUFFICIENT_FUNDS` — likely a holder-side issue; check whether
   the subscription-cycle worker is retrying the same failed cycle.

### 7.3 Worker queue backlog

1. **Queue Depth** panel shows the backlog.
2. If growing — check **Worker Failures** panel; failures trigger
   exponential backoff which slows the drain.
3. Scale workers: bump replicas with `WORKER_MODE=true` (dedicated
   worker containers).
4. Check the DLQ at `/api/admin/queue?view=dlq` for jobs that exceeded
   `maxAttempts`.
