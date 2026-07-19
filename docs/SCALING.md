# Scaling Guide & Cost Estimation

## Scaling Architecture

```
                    ┌─────────────┐
                    │   CDN/Edge  │ (Cloudflare/CloudFront)
                    │  (static)   │
                    └──────┬──────┘
                           │
                    ┌──────▼──────┐
                    │  Load Bal.  │
                    └──────┬──────┘
                           │
           ┌───────────────┼───────────────┐
           │               │               │
    ┌──────▼──────┐ ┌──────▼──────┐ ┌──────▼──────┐
    │  App Server │ │  App Server │ │  App Server │  (horizontal scale)
    │  (web)      │ │  (web)      │ │  (web)      │
    └──────┬──────┘ └──────┬──────┘ └──────┬──────┘
           │               │               │
           └───────────────┼───────────────┘
                           │
              ┌────────────┼────────────┐
              │            │            │
       ┌──────▼──────┐ ┌───▼────┐ ┌────▼─────┐
       │  PostgreSQL │ │ Redis  │ │ Search   │
       │  (primary)  │ │cluster │ │(Meilisrch)│
       │  + replica  │ │        │ │          │
       └─────────────┘ └────────┘ └──────────┘
                           │
                    ┌──────▼──────┐
                    │   Workers   │  (separate container/process)
                    │ (BullMQ)    │
                    └─────────────┘
```

## Scaling Tiers

### 100 Users
- **App**: 1 instance (512MB RAM, 0.5 vCPU)
- **DB**: SQLite or smallest Postgres (512MB)
- **Redis**: not required (in-memory fallback)
- **Search**: in-memory
- **Storage**: local filesystem or smallest S3
- **Workers**: in-process
- **Cost**: ~$5-20/month (Vercel free + Neon free tier)

### 1,000 Users
- **App**: 1-2 instances (1GB RAM, 1 vCPU)
- **DB**: Postgres small (1GB, 1 vCPU) — Neon/Supabase/Vercel Postgres
- **Redis**: 1 instance (256MB) — for rate limiting + caching
- **Search**: Meilisearch small (512MB) or continue in-memory
- **Storage**: S3 standard
- **Workers**: in-process or 1 dedicated worker container
- **Cost**: ~$50-100/month

### 10,000 Users
- **App**: 2-4 instances (2GB RAM, 2 vCPU each) behind a load balancer
- **DB**: Postgres medium (4GB, 2 vCPU) + 1 read replica
- **Redis**: 1 instance (1GB) with persistence
- **Search**: Meilisearch medium (2GB) or Typesense
- **Storage**: S3 + CloudFront CDN
- **Workers**: 2 dedicated worker containers
- **Queue**: Redis-backed BullMQ
- **Cost**: ~$300-600/month

### 100,000 Users
- **App**: 4-8 instances (4GB RAM, 4 vCPU each) — auto-scaling
- **DB**: Postgres large (16GB, 8 vCPU) + 2 read replicas + PgBouncer
- **Redis**: Redis cluster (3 nodes, 4GB each) with HA
- **Search**: Meilisearch/Typesense cluster (3 nodes)
- **Storage**: S3 + CloudFront + lifecycle to Glacier
- **Workers**: 4-8 dedicated worker containers (auto-scaling)
- **Queue**: Redis cluster-backed BullMQ
- **Monitoring**: Prometheus + Grafana + Jaeger
- **Cost**: ~$3,000-6,000/month

### 1,000,000 Users
- **App**: 16-32 instances (8GB RAM, 8 vCPU each) — multi-region auto-scaling
- **DB**: Postgres x-large (64GB, 32 vCPU) + 4 read replicas + PgBouncer + partitioning
- **Redis**: Redis cluster (6 nodes, 16GB each) — multi-AZ
- **Search**: Meilisearch/Typesense cluster (6 nodes, 8GB each)
- **Storage**: S3 multi-region + CloudFront + lifecycle policies
- **Workers**: 16-32 dedicated worker containers (auto-scaling)
- **Queue**: Redis cluster-backed BullMQ or AWS SQS
- **Monitoring**: Full observability stack (Prometheus, Grafana, Jaeger, Sentry)
- **CDN**: Multi-CDN (Cloudflare + CloudFront)
- **Cost**: ~$30,000-60,000/month

## Expected Bottlenecks

### 1. Database Connections
- **Symptom**: `pool_timeout` errors, slow queries
- **Threshold**: ~100 concurrent connections (Postgres default)
- **Mitigation**: PgBouncer (transaction mode), connection_limit=10 per app instance, read replicas for reads

### 2. Recommendation Engine
- **Symptom**: Discovery API slow (> 2s)
- **Threshold**: > 10,000 profiles to score
- **Mitigation**: Recommendation snapshot cache (5min TTL), precompute in worker, Meilisearch for text search

### 3. PaySwap API Rate Limits
- **Symptom**: Deposit/withdrawal failures (429 from PaySwap)
- **Threshold**: PaySwap's API rate limit (check their docs)
- **Mitigation**: Queue payment operations, retry with backoff, batch where possible

### 4. Worker Throughput
- **Symptom**: Queue depth grows unbounded
- **Threshold**: > 10,000 pending jobs
- **Mitigation**: Scale worker containers, increase WORKER_CONCURRENCY, priority queues for critical jobs

### 5. Redis Memory
- **Symptom**: OOM errors in Redis
- **Threshold**: > 4GB of cached data
- **Mitigation**: TTL-based eviction, Redis maxmemory-policy=allkeys-lru, scale to Redis cluster

### 6. Storage Bandwidth
- **Symptom**: Image upload/download slow
- **Threshold**: > 100 concurrent uploads
- **Mitigation**: CDN for reads, multipart uploads for large files, S3 transfer acceleration

### 7. Outbox Event Dispatch
- **Symptom**: Events delayed > 30s
- **Threshold**: > 10,000 pending outbox events
- **Mitigation**: Increase dispatch batch size, add dedicated event dispatcher workers

## Optimization Roadmap

| Phase | Optimization | Impact |
|-------|-------------|--------|
| 1 | Redis for caching + rate limiting | -50% DB load |
| 2 | Meilisearch for discovery | -80% discovery query time |
| 3 | Read replica for analytics | -30% primary DB load |
| 4 | Dedicated worker containers | Unblocks web server |
| 5 | CDN for static + media | -60% bandwidth |
| 6 | Database partitioning | Scales to 100M+ rows |
| 7 | Multi-region deployment | Global latency < 100ms |
| 8 | WebSocket for real-time | -90% polling requests |

## Auto-scaling Configuration

### App Server (Cloud Run)
```yaml
min-instances: 1
max-instances: 20
concurrency: 100
cpu-throttling: false
```

### Workers (Cloud Run job or ECS)
```yaml
min-instances: 1
max-instances: 10
scale-metric: queue-depth
scale-target: 100  # 1 worker per 100 pending jobs
```

### Database (Cloud SQL)
```yaml
tier: db-custom-4-8192
availability-type: REGIONAL
read-replicas: 2
backup: automated (daily + PITR)
```
