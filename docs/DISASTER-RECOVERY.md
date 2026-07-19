# Disaster Recovery

## Overview

This document defines recovery procedures for every failure scenario, with RTO (Recovery Time Objective) and RPO (Recovery Point Objective) targets.

## RTO/RPO Matrix

| Scenario | RTO | RPO | Severity |
|----------|-----|-----|----------|
| Database failure | 1h | 1h (PITR) | Critical |
| Redis failure | 15min | 0 (ephemeral) | High |
| Storage failure | 4h | 24h | High |
| PaySwap outage | 2h | 0 (queue) | Medium |
| Worker failure | 30min | 0 (replay) | Medium |
| Region failure | 4h | 1h | Critical |
| Key compromise | 1h | 0 | Critical |

---

## Recovery Procedures

### 1. Database Failure

**Symptoms**: API returns 500, `/api/readiness` reports `db: fail`

**Steps**:
1. Check database status: `psql $DATABASE_URL -c "SELECT 1"` or cloud console
2. If primary is down, failover to replica (if configured)
3. If data corruption, restore from backup:
   ```bash
   ./scripts/restore-db.sh latest
   # Or for a specific time (PITR):
   ./scripts/restore-db.sh 20260719T153000Z
   ```
4. Verify data integrity: `npm run db:seed -- --check` (dry-run)
5. Restart the app: `docker compose restart app`
6. Verify: `curl https://your-domain/api/readiness`

**Communication**: Notify users via status page. Estimated recovery: 1 hour.

### 2. Redis Failure

**Symptoms**: Rate limiting stops working, caches miss, presence offline

**Steps**:
1. Check Redis: `redis-cli -u $REDIS_URL ping`
2. If Redis is down, the app automatically falls back to in-memory caches (no crash)
3. Restart Redis: `docker compose restart redis` or cloud console
4. The app will reconnect automatically (ioredis handles reconnection)
5. Verify: `redis-cli -u $REDIS_URL ping` → `PONG`

**Note**: In-memory fallback means the app keeps running but loses distributed rate limiting + presence. Single-instance deployments are unaffected; multi-instance deployments may see inconsistent rate limits until Redis recovers.

### 3. Storage Failure

**Symptoms**: Image uploads fail, verification evidence can't be stored

**Steps**:
1. Check storage provider status (S3/GCS console)
2. If S3 is down, switch to fallback provider (if configured) or wait
3. Existing media URLs continue to work if CDN is up (CDN has cached copies)
4. New uploads queue in the MediaWorker (retry with backoff)
5. Once storage recovers, the worker processes the backlog

### 4. PaySwap Outage

**Symptoms**: Deposits/withdrawals fail, webhooks stop arriving

**Steps**:
1. Check PaySwap status page
2. The app automatically falls back to `payswap-mock` if PaySwap is unreachable (configurable via `PAYSWAP_FALLBACK` env)
3. Payment intents stay in `reserved` state — no money is lost
4. The PaymentWebhookWorker polls PaySwap for pending intent statuses every 5 minutes
5. Once PaySwap recovers, pending intents are processed automatically
6. Webhook backlog is processed idempotently (dedup via `externalId`)

**Communication**: "Payments are temporarily delayed. Your funds are safe. We're processing the backlog."

### 5. Worker Failure

**Symptoms**: Background jobs stop (notifications, cycle processing, cleanup)

**Steps**:
1. Check worker health: `GET /api/admin/queue` → worker status
2. If workers crashed, restart: `docker compose restart app` (workers run in-process)
3. For dedicated worker containers: `docker compose restart worker`
4. The outbox table retains all pending events — no data loss
5. Workers resume processing from the outbox on restart
6. DLQ jobs can be requeued via the admin queue dashboard

### 6. Webhook Backlog

**Symptoms**: PaySwap webhooks delayed, payments not completing

**Steps**:
1. Check `/api/admin/queue` for webhook processing queue depth
2. If backlog > 1000, scale workers (increase `WORKER_CONCURRENCY` env)
3. The PaymentWebhookWorker processes webhooks idempotently — duplicates are safe
4. For stuck webhooks, use the admin API to manually reprocess: `POST /api/admin/webhooks/{id}/reprocess`

### 7. Key Compromise

**Symptoms**: NEXTAUTH_SECRET, PAYSWAP_API_KEY, or PAYSWAP_WEBHOOK_SECRET leaked

**Steps**:
1. **NEXTAUTH_SECRET compromise**:
   - Generate new secret: `openssl rand -hex 32`
   - Set `NEXTAUTH_SECRET_V2` to the new value (keep old as `NEXTAUTH_SECRET`)
   - Deploy — the app accepts tokens signed by either secret (grace period)
   - After all sessions expire (30 days max), remove the old secret
   - Force all users to re-login: `POST /api/admin/sessions/revoke-all`

2. **PAYSWAP_API_KEY compromise**:
   - Rotate the key in PaySwap dashboard
   - Update `PAYSWAP_API_KEY` env var
   - Deploy — no user impact (the app uses the new key for new requests)
   - Old key is invalidated by PaySwap

3. **PAYSWAP_WEBHOOK_SECRET compromise**:
   - Rotate in PaySwap dashboard
   - Update `PAYSWAP_WEBHOOK_SECRET` env var
   - Deploy — webhooks signed with the new secret are verified
   - Old webhooks (signed with the old secret) are rejected (replay protection)
   - PaySwap re-delivers recent webhooks with the new signature

### 8. Region Failure

**Symptoms**: Entire region unavailable

**Steps**:
1. DNS failover to secondary region (configured in Route53/Cloudflare)
2. Promote read replica to primary in secondary region
3. Update `DATABASE_URL` + `REDIS_URL` to secondary endpoints
4. Deploy to secondary region
5. Verify: `curl https://your-domain/api/readiness`
6. Once primary region recovers, set up reverse replication

---

## Backup Verification

### Weekly Test
```bash
# Restore latest backup to a test database
./scripts/restore-db.sh latest --target postgresql://test:test@localhost:5432/coterie_test

# Verify data
psql coterie_test -c "SELECT COUNT(*) FROM User"
psql coterie_test -c "SELECT COUNT(*) FROM WalletTransaction"
psql coterie_test -c "SELECT COUNT(*) FROM Partnership"

# Clean up
dropdb coterie_test
```

### Monthly Drill
- Simulate database failure (stop postgres)
- Execute recovery procedure
- Measure actual RTO vs target
- Document gaps
