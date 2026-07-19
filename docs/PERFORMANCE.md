# Performance Architecture

## Performance Budget

| Metric | Target | Measurement |
|--------|--------|-------------|
| LCP (Largest Contentful Paint) | < 2.5s | Lighthouse / CrUX |
| FID (First Input Delay) | < 100ms | Lighthouse / CrUX |
| CLS (Cumulative Layout Shift) | < 0.1 | Lighthouse / CrUX |
| API p50 latency | < 200ms | OpenTelemetry traces |
| API p95 latency | < 500ms | OpenTelemetry traces |
| API p99 latency | < 2000ms | OpenTelemetry traces |
| DB query p95 | < 100ms | Prisma query logs |
| Redis p95 | < 10ms | Redis latency metrics |
| Page load (cold) | < 3s | Lighthouse |
| Time to interactive | < 3.5s | Lighthouse |

## Database Query Optimization

### Index Strategy
All foreign keys indexed. Composite indexes on common query patterns:
- `Partnership(holderId, active)` — user's subscriptions
- `Application(profileId, state)` — pending applications
- `MonthlyCycle(state, periodEnd)` — due cycles
- `WalletTransaction(userId, createdAt)` — transaction history
- `OutboxEvent(state, createdAt)` — event dispatcher
- `AuditLog(entityType, entityId)` — entity audit trail

### Query Analysis
```bash
# Run the query analyzer
npm run db:analyze

# Enable Prisma query logging (dev only)
# Already enabled: log: ['error', 'warn']
# For deep analysis, temporarily set log: ['query']
```

### N+1 Prevention
- Use `include` / `select` in Prisma to fetch related data in one query
- The discovery API uses a single `findMany` with `include: { owner: true }`
- The recommendation engine batches profile loads

## Redis Caching Strategy

| Cache | TTL | Invalidation |
|-------|-----|-------------|
| Policy cache | 60s | On policy update |
| Feature flag cache | 30s | On flag update |
| Recommendation snapshot | 5min | On recompute |
| Permission cache | 5min | On role change |
| Session (rate limit) | 60s | Sliding window |
| Presence (online) | 60s | On heartbeat |
| Typing indicators | 5s | On stop typing |
| Unread counts | Persistent | On message read |
| OTP storage | 5min | One-time use |
| Magic link | 15min | One-time use |

## CDN Configuration

### Static Assets
- `_next/static/*` → `Cache-Control: public, max-age=31536000, immutable` (1 year, files are content-hashed)
- `storage/*` (public media) → `Cache-Control: public, max-age=86400` (1 day)
- API responses → `Cache-Control: no-store`

### CDN Setup
- **Cloudflare**: proxy all traffic, enable "Cache Everything" for static + "Bypass Cache" for `/api/*`
- **CloudFront**: origin = the app, cache behaviors for `/_next/static/*` (1yr) + `/storage/*` (1day)
- **Vercel**: automatic edge caching for static, `stale-while-revalidate` for ISR

## Image Optimization

### Pipeline
1. Upload → `MediaUploadService` validates mimetype + size
2. `MediaProcessingService` generates responsive sizes: 1600, 800, 400, 200, 100px
3. Each size converted to WebP (60% smaller than JPEG) + AVIF (30% smaller than WebP)
4. Stored with keys: `profiles/{userId}/avatar-{ts}-{size}.webp`
5. CDN serves the appropriate size based on `Accept` header + viewport

### Serving
- `<img srcset=".../avatar-200.webp 200w, .../avatar-400.webp 400w" sizes="100vw">`
- Next.js `<Image>` component handles this automatically when using `loader`

## Code Splitting

### Route-level
Next.js App Router automatically code-splits per route segment. Each view (`discovery`, `wallet`, etc.) is a separate chunk.

### Component-level
- `ProfileDetail` (sheet) — dynamically imported (`next/dynamic`)
- `AdminView` — dynamically imported (only loaded for admins)
- Swagger UI — loaded via CDN (not bundled)

### Bundle Analysis
```bash
npm run bundle:analyze   # ANALYZE=true next build
# Opens a treemap of the bundle
```

## HTTP Compression
- Next.js enables gzip by default in production
- For Brotli (20% smaller), configure in `next.config.ts` (or use a CDN that supports it)
- Cloudflare/CloudFront auto-negotiate Brotli

## Streaming + Lazy Hydration

### Streaming
- Next.js App Router streams server-rendered HTML via React Suspense
- The app shell loads immediately, views stream in

### Lazy Hydration
- Non-critical components (footer, secondary cards) can use `hydrateRoot` with `defer`
- Currently not implemented — the app is small enough that full hydration is fast

## Incremental Static Generation (ISR)
Not currently used (the app is fully dynamic due to auth). Could be used for:
- Public profile pages (if made public) → `revalidate: 60`
- Blog/docs pages → static

## Virtualized Lists
- The discovery grid uses CSS grid (no virtualization needed for < 100 items)
- The admin audit log table should use virtualization if > 1000 rows (use `@tanstack/react-virtual` — already a dependency via `@tanstack/react-table`)

## Performance Monitoring
- OpenTelemetry traces for every request (see `/api/metrics` for Prometheus)
- Sentry for error tracking (set `SENTRY_DSN`)
- Grafana dashboard at `docs/dashboards/coterie-overview.json`
- Alert thresholds in `docs/MONITORING.md`

## Optimization Roadmap

| Priority | Item | Impact | Effort |
|----------|------|--------|--------|
| 1 | Profile images via Next.js `<Image>` with CDN | -500ms LCP | Low |
| 2 | Redis-backed recommendation cache (already built) | -200ms discovery | Done |
| 3 | Meilisearch for profile search (already built) | -100ms search | Med |
| 4 | Database read replica for discovery | -50ms p95 | Med |
| 5 | Edge caching for public profiles | -200ms LCP | Med |
| 6 | Brotli compression via CDN | -30KB transfer | Low |
| 7 | Virtualized admin tables | Smooth 10k rows | Low |
| 8 | WebSocket for real-time chat (replace polling) | -90% requests | High |
