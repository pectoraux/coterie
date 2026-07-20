# Observability Certification

## Overview

The Coterie platform has full observability coverage through OpenTelemetry traces, structured logs, Prometheus metrics, and Sentry error tracking.

## 1. OpenTelemetry Distributed Tracing

### Implementation
- **SDK**: `src/lib/observability/otel.ts` — lazy-loaded NodeSDK with auto-instrumentations
- **Boot**: called from `src/instrumentation.ts` (guarded on `NEXT_RUNTIME === 'nodejs'`)
- **Exporters**: OTLP/HTTP (default), Jaeger (legacy), Console (dev)

### Instrumented Services
| Service | File | Spans |
|---------|------|-------|
| Wallet Service | `src/lib/payment/wallet-service.ts` | deposit, withdraw, transfer |
| PaySwap Client | `src/infrastructure/payments/payswap/client.ts` | each REST request |
| Subscription Engine | `src/lib/domain-engine/subscription-engine.ts` | activatePartnership, processCycle |
| Recommendation Engine | `src/lib/domain-engine/recommendation-engine.ts` | recommend |
| Meeting Service | `src/lib/domain-engine/meeting-service.ts` | submitProof |
| Worker Runner | `src/lib/workers/runner.ts` | each job execution |
| Event Bus | `src/lib/events/bus.ts` | dispatchPending |

### Trace Flow
```
HTTP Request
  → API Route (auto-instrumented by http module)
    → Domain Service (withSpan)
      → Prisma Query (auto-instrumented)
      → Redis Call (auto-instrumented by ioredis)
      → PaySwap API Call (withSpan + attributes)
    → Response
  → X-Trace-Id header set on response
```

### Viewing Traces
```bash
# Option 1: Jaeger (local)
docker run -d -p 16686:16686 jaegertracing/all-in-one
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 npm run dev
# Open http://localhost:16686

# Option 2: Grafana Tempo
OTEL_EXPORTER_OTLP_ENDPOINT=http://tempo:4318 npm run dev

# Option 3: Datadog
OTEL_EXPORTER_OTLP_ENDPOINT=https://trace.agent.datadoghq.com npm run dev
```

## 2. Correlation IDs

### Headers on Every Response
| Header | Source | Purpose |
|--------|--------|---------|
| `X-Request-Id` | Generated or passed through | Unique per request |
| `X-Correlation-Id` | Passed through or = request ID | Cross-service tracing |
| `X-Trace-Id` | OpenTelemetry span context ID | Distributed trace link |

### Log Fields
Every structured log entry includes:
```json
{
  "ts": "2026-07-19T12:00:00.000Z",
  "level": "info",
  "message": "Payment completed",
  "requestId": "req_abc123",
  "correlationId": "req_abc123",
  "userId": "cmr...",
  "traceId": "4a5b6c...",
  "spanId": "d7e8f9...",
  "paymentIntentId": "int_..."
}
```

### Audit Log Fields
Every audit log entry includes: `actorId`, `action`, `entityType`, `entityId`, `ip`, `userAgent`, `requestId`, `correlationId`, `outcome`.

## 3. Structured Logs

### Format
JSON to stdout, one line per entry:
```json
{"ts":"...","level":"info","message":"...","meta":{...}}
```

### Log Levels
| Level | When | Environment |
|-------|------|-------------|
| debug | Verbose diagnostics | development only |
| info | Normal operations | all environments |
| warn | Degraded but functional | all environments |
| error | Failures requiring attention | all environments |

### Log Aggregation
Ship logs to your log aggregator via stdout (Docker/Kubernetes captures automatically):

**Datadog**: `LOG_LEVEL=info` + Datadog Agent collects stdout
**Splunk**: `LOG_LEVEL=info` + Splunk Universal Forwarder
**ELK**: `LOG_LEVEL=info` + Filebeat
**Loki**: `LOG_LEVEL=info` + Promtail

## 4. Prometheus Metrics

### Endpoint
`GET /api/metrics` — returns Prometheus text format (`text/plain; version=0.0.4`)

### Metrics Catalog (18 business metrics)
| Metric | Type | Labels |
|--------|------|--------|
| `coterie_registrations_total` | counter | source |
| `coterie_applications_total` | counter | state |
| `coterie_partnerships_active` | gauge | |
| `coterie_revenue_total` | counter | currency |
| `coterie_deposits_total` | counter | method, currency |
| `coterie_withdrawals_total` | counter | method, currency |
| `coterie_payment_failures_total` | counter | reason |
| `coterie_meetings_verified_total` | counter | |
| `coterie_meetings_failed_total` | counter | reason |
| `coterie_recommendation_ctr` | gauge | |
| `coterie_lottery_participation_total` | counter | |
| `coterie_verification_requests_total` | counter | category, state |
| `coterie_worker_failures_total` | counter | worker |
| `coterie_queue_length` | gauge | queue |
| `coterie_api_latency_ms` | histogram | route, method, status |
| `coterie_db_latency_ms` | histogram | operation |
| `coterie_redis_latency_ms` | histogram | operation |
| `coterie_webhook_failures_total` | counter | provider, eventType |

### Scrape Config
```yaml
# prometheus.yml
scrape_configs:
  - job_name: 'coterie'
    metrics_path: '/api/metrics'
    static_configs:
      - targets: ['app:3000']
    scrape_interval: 15s
```

## 5. Grafana Dashboard

### Dashboard File
`docs/dashboards/coterie-overview.json` — importable into any Grafana instance.

### Panels
1. API Latency (p50/p95/p99) — `coterie_api_latency_ms`
2. Error Rate — `rate(coterie_payment_failures_total[5m])`
3. Active Partnerships — `coterie_partnerships_active`
4. Revenue (30d) — `sum(coterie_revenue_total[30d])`
5. Queue Depth — `coterie_queue_length`
6. Worker Health — `rate(coterie_worker_failures_total[5m])`
7. DB Latency — `coterie_db_latency_ms`
8. Redis Latency — `coterie_redis_latency_ms`

## 6. Alert Routing

### Alert Thresholds
| Metric | Warning | Critical | Action |
|--------|---------|----------|--------|
| API latency p95 | > 500ms | > 2000ms | Investigate slow routes |
| Error rate (5xx) | > 1% | > 5% | Check logs + traces |
| Payment failures | > 5/min | > 20/min | Check PaySwap status |
| Queue depth | > 1000 | > 10000 | Scale workers |
| Worker failures | > 10/min | > 50/min | Check worker logs |
| DB latency p95 | > 100ms | > 500ms | Check slow queries |
| Redis latency p95 | > 10ms | > 50ms | Check Redis health |
| Webhook failures | > 5/min | > 20/min | Check PaySwap + signatures |

### PagerDuty Integration
```yaml
# docs/alerts/alert-routing.yml
pagerduty:
  integration_key: "your-pagerduty-integration-key"
  severity_mapping:
    critical: "critical"
    warning: "warning"
  routes:
    - name: "payments"
      matchers: ["payment_failure", "webhook_failure"]
      service: "payments-oncall"
    - name: "infrastructure"
      matchers: ["db_latency", "redis_latency", "queue_depth"]
      service: "infra-oncall"
```

### Slack Integration
```yaml
slack:
  webhook_url: "https://hooks.slack.com/services/..."
  channel: "#coterie-alerts"
  severity: ["warning", "critical"]
```

### OpsGenie Integration
```yaml
opsgenie:
  api_key: "your-opsgenie-api-key"
  responders:
    - type: "team"
      id: "engineering"
```

## 7. Sentry Error Tracking

### Configuration
```bash
SENTRY_DSN=https://xxx@sentry.io/123
SENTRY_ENVIRONMENT=production
SENTRY_TRACES_SAMPLE_RATE=0.1
```

### Integration
`src/lib/observability/sentry.ts`:
- Lazy-loaded (only activates when `SENTRY_DSN` is set)
- `captureException(err, context)` — captures with user + request context
- `setSentryUser(user)` — attributes errors to users
- `addBreadcrumb(category, message)` — traces user actions leading to errors
- Falls back to structured logs if `@sentry/nextjs` not installed

## 8. Health Checks

### Liveness (`GET /api/health`)
```json
{"status":"ok","uptime":3600,"timestamp":"..."}
```
Always returns 200 unless the process is shutting down. Used by load balancers.

### Readiness (`GET /api/readiness`)
```json
{"status":"ready","checks":{"db":"ok","storage":"ok"},"latencyMs":24}
```
Returns 503 if DB or storage is unreachable. Used by Kubernetes/Vercel to route traffic.

### Metrics (`GET /api/metrics`)
Prometheus-format text. Used by Prometheus scraper.
