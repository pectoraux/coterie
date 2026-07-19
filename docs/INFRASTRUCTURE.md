# Infrastructure Architecture

## Overview

Coterie is a production-grade PWA for exclusive paid partnerships, built on Next.js 16 with an event-driven, provider-abstracted architecture. The system scales from a single developer laptop to a multi-region cloud deployment with minimal architectural changes.

## System Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                           CLIENT (PWA)                               │
│  Next.js 16 App Router · React 19 · Tailwind 4 · shadcn/ui · PWA    │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ HTTPS
┌──────────────────────────────▼──────────────────────────────────────┐
│                        EDGE / CDN LAYER                              │
│  Cloudflare/CloudFront · Security Headers · CSRF · Rate Limit       │
│  (src/middleware.ts)                                                 │
└──────────────────────────────┬──────────────────────────────────────┘
                               │
┌──────────────────────────────▼──────────────────────────────────────┐
│                      APPLICATION LAYER (Next.js)                     │
│  ┌─────────────┐  ┌──────────────┐  ┌─────────────────────────────┐ │
│  │ API Routes   │  │ Server Comp. │  │ Instrumentation (OTel)      │ │
│  │ (28 routes)  │  │ (pages)      │  │ Graceful Shutdown           │ │
│  └──────┬───────┘  └──────────────┘  └─────────────────────────────┘ │
│         │                                                            │
│  ┌──────▼────────────────────────────────────────────────────────┐  │
│  │                    DOMAIN SERVICES                             │  │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────────────┐  │  │
│  │  │Subscription│ │ Rating  │ │Recommend.│ │ Verification     │  │  │
│  │  │ Engine   │ │ Engine  │ │ Engine  │ │ Service           │  │  │
│  │  └──────────┘ └──────────┘ └──────────┘ └──────────────────┘  │  │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────────────┐  │  │
│  │  │ Meeting  │ │ Policy   │ │ Feature  │ │ Search Service   │  │  │
│  │  │ Service  │ │ Engine   │ │ Flags    │ │                  │  │  │
│  │  └──────────┘ └──────────┘ └──────────┘ └──────────────────┘  │  │
│  └────────────────────────────────────────────────────────────────┘  │
│         │                                                            │
│  ┌──────▼────────────────────────────────────────────────────────┐  │
│  │                  EVENT-DRIVEN CORE                              │  │
│  │  Outbox Pattern · Saga · Idempotency · 37 Domain Events       │  │
│  │  State Machines (Application/Partnership/Meeting/etc.)        │  │
│  └──────┬────────────────────────────────────────────────────────┘  │
│         │                                                            │
│  ┌──────▼────────────────────────────────────────────────────────┐  │
│  │             PROVIDER ABSTRACTIONS (swappable)                  │  │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────────────┐  │  │
│  │  │ Payment  │ │ Storage  │ │ Search   │ │ Queue            │  │  │
│  │  │ (PaySwap)│ │ (S3/GCS) │ │(Meili/TS)│ │(BullMQ/SQS)     │  │  │
│  │  └──────────┘ └──────────┘ └──────────┘ └──────────────────┘  │  │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐                       │  │
│  │  │ Redis    │ │ OTel     │ │ Notif.   │                       │  │
│  │  │ (cache)  │ │ (tracing)│ │ (channels)│                      │  │
│  │  └──────────┘ └──────────┘ └──────────┘                       │  │
│  └────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────┬──────────────────────────────────────┘
                               │
           ┌───────────────────┼───────────────────┐
           │                   │                   │
    ┌──────▼──────┐    ┌───────▼───────┐  ┌───────▼───────┐
    │ PostgreSQL  │    │    Redis      │  │  Meilisearch  │
    │ (primary +  │    │  (cache +     │  │  (search      │
    │  replicas)  │    │   queue +     │  │   index)      │
    │             │    │   presence)   │  │               │
    └─────────────┘    └───────────────┘  └───────────────┘
           │
    ┌──────▼──────┐
    │    S3/GCS   │
    │ (media +    │
    │  backups)   │
    └─────────────┘
                               │
                    ┌──────────▼──────────┐
                    │     PaySwap API     │
                    │ (payment processor) │
                    │ (blockchain hidden) │
                    └─────────────────────┘
```

## Provider Abstractions

Every external dependency is behind an interface. Swapping a provider requires NO business logic changes.

| Provider | Interface | Implementations | Selection |
|----------|-----------|-----------------|-----------|
| Payment | `PaymentProvider` | mock, payswap-mock, payswap-sandbox, payswap | `PAYMENT_PROVIDER` env |
| Storage | `StorageProvider` | local, S3, GCS, Firebase, Azure Blob | `STORAGE_PROVIDER` env |
| Search | `SearchProvider` | memory, Meilisearch, Typesense | `SEARCH_PROVIDER` env |
| Queue | `JobQueue` | memory, Redis (BullMQ), SQS | `QUEUE_PROVIDER` env |
| Cache | `Cache` | memory, Redis | `REDIS_URL` env |
| Rate Limiter | `RateLimiter` | memory, Redis | `REDIS_URL` env |
| Lock | `DistributedLock` | memory, Redis | `REDIS_URL` env |
| Tracing | OTel SDK | Console, OTLP, Jaeger | `OTEL_EXPORTER_*` env |
| Notifications | `NotificationChannelAdapter` | noop, console, (pluggable) | Code registration |

## Event-Driven Architecture

### Transactional Outbox
Every business operation writes to the DB + an `OutboxEvent` row in the same transaction. A background dispatcher reads pending events and invokes handlers. No event is lost — if the app crashes, events are still in the DB.

### 37 Domain Events
ApplicationSubmitted, ApplicationAccepted, PartnershipActivated, MonthlyPaymentCreated, MeetingVerified, RatingSubmitted, LotteryCompleted, SwapAccepted, DepositCompleted, WithdrawalCompleted, WebhookProcessed, FundsLocked, FundsReleased, etc.

### Saga Pattern
Multi-step operations (e.g., ActivatePartnership) use sagas with compensation:
1. Reserve funds → 2. Create partnership → 3. Create cycles → 4. Process first payment
If step 3 fails: compensate step 2 (delete partnership) + step 1 (release funds).

### State Machines
7 domain state machines (Application, Partnership, VerificationRequest, Meeting, Swap, Lottery, MonthlyCycle) with guards + onEnter hooks. Illegal transitions throw `InvalidTransitionError`.

## Policy Engine

Centralized, database-configurable, versioned, auditable business rules. 37 policies across 12 categories (partner, subscription, payment, meeting, lottery, verification, rating, recommendation, swap, wallet, notification, moderation). Overrides by scope (global/country/role/user). No hardcoded limits in business code.

## Feature Flags

Database-configurable with: global, per-country, per-role, per-user, percentage rollout, time-based, and app-version targeting. No deployments required to enable features.

## Workers

10 background workers with retries, backoff, DLQ, priority, scheduling:
1. PaymentWebhookWorker — processes PaySwap webhooks + polls pending intents
2. SubscriptionCycleWorker — processes monthly cycles + renewals
3. NotificationWorker — sends notifications across channels
4. RecommendationWorker — recomputes recommendation snapshots
5. MediaWorker — processes uploads (thumbnails, optimization)
6. VerificationExpiryWorker — expires stale verifications
7. ReconciliationWorker — reconciles app ledger vs PaySwap
8. CleanupWorker — deletes expired data
9. AnalyticsWorker — aggregates daily metrics
10. MeetingWorker — expires/syncs meeting proofs

## Observability

- **Structured logging**: JSON logs with requestId, correlationId, userId
- **OpenTelemetry**: distributed traces for HTTP, DB, Redis, queues, PaySwap, workers
- **Metrics**: Prometheus endpoint at `/api/metrics` (18 business metrics)
- **Health checks**: `/api/health` (liveness) + `/api/readiness` (readiness — checks DB + storage)
- **Error tracking**: Sentry-compatible abstraction (`captureError`)
- **Grafana dashboard**: `docs/dashboards/coterie-overview.json`

## Security

- **Auth**: NextAuth v4 (credentials, magic link, Google, Apple, GitHub), JWT, 9 roles, 35 DB-driven permissions
- **CSRF**: same-origin check in middleware
- **Rate limiting**: auth (10/min), API (100/min) — Redis-backed when available
- **Security headers**: CSP, X-Frame-Options, COOP, CORP, HSTS (prod), nosniff
- **Webhook verification**: HMAC-SHA256 signatures + replay detection (>1hr rejected)
- **Account security**: lockout after 5 failures, session revocation, device management
- **Audit logging**: every mutation logged (who/what/when/before/after/IP/device)
- **Password hashing**: scrypt
- **Demo mode**: `DEMO_ENVIRONMENT=false` disables all demo accounts + simulated behavior

## Deployment Targets

| Target | Status | Notes |
|--------|--------|-------|
| Vercel | ✅ | Standalone build, env vars in dashboard, Postgres via Neon |
| Docker | ✅ | `docker compose up` (includes postgres + redis + app) |
| Google Cloud Run | ✅ | Docker image + Cloud SQL |
| Firebase App Hosting | ✅ | apphosting.yaml + Cloud SQL |
| AWS ECS Fargate | ✅ | Docker image + RDS |

## Database

- **Dev**: SQLite (zero-config)
- **Prod**: PostgreSQL (55+ models, 52+ indexes, read replicas, PgBouncer, PITR)
- **Migrations**: `prisma migrate deploy` (prod) / `prisma db push` (dev)
- **Backups**: daily full + WAL archiving, 30-day retention, `scripts/backup-db.sh`

## Cost Estimation

See `docs/SCALING.md` for detailed cost breakdowns at each user tier:
- 100 users: ~$5-20/month
- 1,000 users: ~$50-100/month
- 10,000 users: ~$300-600/month
- 100,000 users: ~$3,000-6,000/month
- 1,000,000 users: ~$30,000-60,000/month

## Documentation Index

| Document | Purpose |
|----------|---------|
| `ARCHITECTURE.md` | Full architecture (2600+ lines) |
| `DEPLOYMENT.md` | Deployment guides for all targets |
| `DATABASE.md` | Database hardening, migrations, backups |
| `SECURITY.md` | Security headers, CSRF, key rotation, OWASP |
| `MONITORING.md` | Metrics, alerts, Grafana setup |
| `PERFORMANCE.md` | Performance budget, caching, optimization |
| `DISASTER-RECOVERY.md` | Recovery procedures for every scenario |
| `COMPLIANCE.md` | GDPR, CCPA, data retention, consent |
| `SCALING.md` | Scaling tiers, bottlenecks, cost estimation |
| `CI-CD.md` | GitHub Actions pipeline |
| `PAYSWAP_BOUNDARY_AUDIT.md` | Payment boundary enforcement |
| `ENVIRONMENT.md` | All 60+ env vars documented |
| `docs/openapi.json` | OpenAPI 3.1 spec (422KB) |
| `docs/dashboards/coterie-overview.json` | Grafana dashboard |
