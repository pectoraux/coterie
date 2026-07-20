# I1-I3 — Policy Engine + Feature Flag Platform + Redis Abstraction

**Agent:** main (Z.ai Code)
**Task:** Add three foundational infrastructure layers (Policy Engine I1, Feature Flag Platform I2, Redis abstraction I3) to the Coterie Next.js 16 platform.

## Scope

Three new infrastructure layers added under `src/lib/`:

1. **`src/lib/policy/`** — Policy Engine (I1)
2. **`src/lib/feature-flags/`** — Feature Flag Platform (I2)
3. **`src/lib/redis/`** — Redis abstraction with in-memory fallback (I3)

Plus API routes, Prisma schema additions (synced across SQLite + PostgreSQL), seed wiring, `.env.example` documentation, and Redis L2 caching wired into the Policy Engine + Feature Flag Platform.

## Work Log

### I3 — Redis Abstraction (created FIRST because I1 + I2 depend on it)

**`src/lib/redis/client.ts`** — lazy ioredis singleton:
- `getRedisClient(): Promise<Redis | null>` — lazily creates an ioredis client if `REDIS_URL` is set. Returns `null` if not configured (dev mode) or if connection fails. Caches the instance.
- `peekRedisClient()` — synchronous peek for hot paths.
- `resetRedisClient()`, `disconnectRedis()` — for graceful shutdown + tests.
- ioredis is imported LAZILY inside `getRedisClient()` so a missing optional dep never crashes boot.
- Connection events: `error` → log + reset cache (next call retries); `connect` → log; `close` → reset cache (fall back to memory).
- `maxRetriesPerRequest: null` (BullMQ-safe; required by the existing worker queue).
- URL is redacted (password stripped) in logs.

**`src/lib/redis/cache.ts`** — `Cache` abstraction:
- `interface Cache { get, set, del, delPattern, incr }` — uniform interface for ephemeral KV.
- `MemoryCache` — in-process `Map` with TTL. Sliding-window semantics for `incr` (uses a single counter with TTL — fixed-window, like Redis).
- `RedisCache` — wraps ioredis with JSON serialization. `delPattern` uses SCAN (not KEYS) to avoid blocking Redis on large keyspaces. `incr` uses MULTI (INCR + EXPIRE) for atomicity.
- `getCache()` (sync, returns Memory immediately, triggers async Redis resolution in background) + `getCacheAsync()` (async, resolves Redis if available).
- Singletons cached per-process.

**`src/lib/redis/rate-limiter.ts`** — `RateLimiter` abstraction:
- `interface RateLimiter { check(key, limit, windowMs) → { allowed, remaining, retryAfter } }`.
- `MemoryRateLimiter` — sliding window of timestamps per key (same algorithm as the existing `src/lib/api/middleware.ts` rate limiter).
- `RedisRateLimiter` — fixed-window counter via `Cache.incr` (atomic INCR + EXPIRE via MULTI).
- `getRateLimiter()` / `getRateLimiterAsync()` — singletons.
- `rateLimit(key, limit, windowMs)` convenience export.

**`src/lib/redis/lock.ts`** — `DistributedLock` abstraction:
- `interface DistributedLock { acquire(key, ttlMs) → token|null, release(key, token) → bool, withLock(key, ttlMs, fn, opts?) → T }`.
- `MemoryLock` — in-process Map of `key → { token, expiresAt, timer }`. Auto-expires via `setTimeout`.
- `RedisLock` — `SET NX PX ttl` for acquire (Redlock-lite) + Lua compare-and-del for safe release (atomic check that the token matches before deleting — prevents releasing a lock you no longer own).
- `withLock` retries with exponential backoff (25ms → 500ms cap) until `acquireTimeoutMs` (default 5s); throws if it can't acquire.
- `getLock()` / `getLockAsync()` — singletons.

**`src/lib/redis/presence.ts`** — online status + typing + unread counts:
- `setOnline(userId)` — SET with TTL 60s.
- `setOffline(userId)` — DEL.
- `isOnline(userId)` — GET.
- `getOnlineUsers()` — SCAN `coterie:presence:online:*` keyspace, return userIds.
- `setTyping(convId, userId)` — SET with TTL 5s.
- `getTyping(convId)` — SCAN `coterie:presence:typing:{convId}:*`.
- `incrementUnread(convId, userId)` — INCR (TTL = none; counters persist until cleared).
- `clearUnread(convId, userId)` — DEL.
- `getUnread(convId, userId)` — GET (returns 0 if missing).
- All use the `Cache` abstraction (Redis if available, memory otherwise).
- Memory enumeration uses a typed cast to peek at the MemoryCache store; Redis enumeration uses SCAN.

**`src/lib/redis/otp.ts`** — OTP + magic-link storage:
- `storeOtp(key, code, ttlSec)` — SET `{ code, attempts: 0 }` with TTL.
- `verifyOtp(key, code, opts?: { maxAttempts })` — one-time-use: deletes on success; increments attempts on failure; auto-invalidates after `maxAttempts` (default 5) failed attempts.
- `peekOtp(key)` — admin/debug peek without consuming.
- `invalidateOtp(key)` — manual invalidate (e.g. when issuing a new one).
- `storeMagicLink(token, email, ttlSec)` — SET `{ email }` with TTL.
- `consumeMagicLink(token)` — one-time-use: returns email + deletes on success, returns `null` if missing.
- `peekMagicLink(token)` — admin/debug peek.
- All use the `Cache` abstraction.

**`src/lib/redis/index.ts`** — barrel re-exporting the full surface area: client + cache + rate-limiter + lock + presence + OTP.

### I1 — Policy Engine

**`src/lib/policy/types.ts`** — TypeScript types:
- `PolicyCategory` union (partner | subscription | payment | meeting | lottery | verification | rating | recommendation | swap | wallet | notification | moderation).
- `PolicyType` union (number | boolean | string | json | percentage).
- `PolicyScope` union (global | country | role | user).
- `PolicyValue<T>` interface (value + key + type + version + source + matchedScope + matchedScopeValue).
- `PolicyContext` interface ({ userId?, role?, country?, userAgent? }).
- `PolicyDefinition` interface (the in-memory catalog row).
- `PolicyRow` interface (admin API shape).
- `PolicyAuditAction` union (created | updated | overridden | deleted | rollback).

**`src/lib/policy/defaults.ts`** — `DEFAULT_POLICIES` catalog: 37 default policies across all 12 categories (partner, subscription, payment, meeting, lottery, verification, rating, recommendation, swap, wallet, notification, moderation). Includes `getDefaultPolicyMap()` helper. Each entry has key, name, description, category, type, defaultValue (JSON-encoded).

**`src/lib/policy/cache.ts`** — L1 (in-process Map) + L2 (Redis via `getCacheAsync()`) cache:
- Cache key shape: `coterie:policy:{policyKey}:{ctxHash}` where `ctxHash` is a stable FNV-1a hash of (userId, role, country).
- TTL 60s default.
- `get(policyKey, ctx)` — L1 → L2 → null (populates L1 on L2 hit).
- `set(policyKey, ctx, value, ttlSec)` — write both L1 + L2.
- `invalidate(policyKey?)` — clear one policy (all contexts) or all policies.
- `invalidatePattern(glob)` — clear keys matching a glob (e.g. `payment:*`).
- `resetPolicyCache()` — test-only escape hatch.

**`src/lib/policy/engine.ts`** — `PolicyEngine` class:
- `get<T>(key, ctx?, defaultValue?): Promise<T>` — resolution algorithm:
  1. Check L1 + L2 cache. If hit, return.
  2. Load `Policy` row by key (with overrides). If missing, seed defaults once + retry.
  3. If still missing, fall back to in-memory `DEFAULT_POLICIES` catalog. If not in catalog either, throw `PolicyNotFoundError` (or return `defaultValue` if provided).
  4. Resolve overrides: walk `user > role > country > global` in specificity order; first match wins.
  5. If override matched, use its value. Otherwise use `policy.value` (if non-null) or `policy.defaultValue`.
  6. Parse JSON according to `policy.type` (number/percentage → Number, boolean → Boolean, string → String, json → any).
  7. Cache + return.
- `getMany(keys, ctx?)` — batch resolve (parallel `get()` calls).
- `set(key, value, reason?, actorId?)` — update `policy.value`, increment version, write `PolicyAuditLog` (action=`updated`, before/after snapshots), invalidate cache. Runs in `db.$transaction`.
- `setOverride(key, scope, scopeValue, value, reason?, actorId?)` — upsert `PolicyOverride`, increment version, write audit log (action=`overridden`), invalidate cache.
- `removeOverride(key, scope, scopeValue)` — delete override, increment version, write audit log (action=`overridden` with `removed: true`), invalidate cache.
- `getHistory(key, limit=50)` — audit log entries (newest first).
- `rollback(key, toVersion, actorId?)` — restore `policy.value` from the audit log entry whose `version === toVersion` (parses the `after` snapshot to recover the value at that version). Increments version. Writes audit log (action=`rollback`).
- `invalidateCache(key?)` — clears cache for one or all policies.
- `seedDefaults()` — idempotent: walks `DEFAULT_POLICIES`, skips keys that already exist, inserts missing ones inside a transaction + writes `created` audit log entries. Safe to call multiple times.
- `listAll()` — admin UI: all policies with overrides.
- `getDetail(key)` — admin UI: one policy with overrides + last 50 audit entries.
- `create(def, actorId?)` — create a new policy (throws if key exists).
- `deactivate(key, actorId?)` — soft-delete (set `active=false`).
- Exported singleton: `export const policyEngine = new PolicyEngine()`.

**`src/lib/policy/index.ts`** — barrel.

### I1 — Policy Admin API

**`src/app/api/admin/policies/route.ts`** — list/create/resolve:
- `GET /api/admin/policies` — list all policies with current resolved value + overrides.
- `GET /api/admin/policies?key=X&userId=Y&role=Z&country=GH` — resolve a single policy for a context.
- `POST /api/admin/policies` — create a new policy (validates category, type, JSON-parseable defaultValue).
- Permission: `admin.config.edit`.

**`src/app/api/admin/policies/[id]/route.ts`** — detail/update/deactivate:
- `GET /api/admin/policies/[id]` — policy detail + audit history (last 50 entries).
- `PATCH /api/admin/policies/[id]` — update value (creates a new version via `policyEngine.set()`).
- `DELETE /api/admin/policies/[id]` — deactivate (soft delete via `policyEngine.deactivate()`).
- The `[id]` segment accepts either the policy `id` (cuid) OR its `key` (dot-notation) for ergonomic access from the admin UI.

**`src/app/api/admin/policies/[id]/overrides/route.ts`** — add/remove overrides:
- `POST /api/admin/policies/[id]/overrides` — add or replace an override (validates scope, scopeValue rules: `global` must have null scopeValue, others must have a scopeValue).
- `DELETE /api/admin/policies/[id]/overrides?scope=user&scopeValue=<userId>` — remove an override.

### I2 — Feature Flag Platform

**`src/lib/feature-flags/cache.ts`** — L1 + L2 cache (same pattern as policy cache):
- Cache key shape: `coterie:ff:{flagKey}:{ctxHash}` (hash includes userId, role, country, appVersion).
- TTL 30s default.
- `get(flagKey, ctx)`, `set(flagKey, ctx, value, ttlSec)`, `invalidate(flagKey?)`, `invalidatePattern(glob)`.

**`src/lib/feature-flags/service.ts`** — `FeatureFlagService`:
- `isEnabled(key, ctx?): Promise<boolean>` — resolution algorithm:
  1. Check L1 + L2 cache. If hit, return.
  2. Load `FeatureFlag` row (with rollouts, audiences, schedules). If missing or `enabled=false` → false (cached).
  3. Schedule check: if any schedule exists but we're outside its window → false.
  4. Audience check: explicit `exclude` → false. Explicit `include` → true (skip rollout). Otherwise fall through.
  5. Rollout: hash `(userId + salt)` to a 0-99 bucket. If bucket < pct → enabled. If no userId → enabled iff pct >= 100.
  6. Cache (TTL 30s) + return.
- `getFlag(key)` — raw flag config (admin UI).
- `listFlags()` — all flags (admin UI).
- `createFlag(key, name, description?)` — create a new flag (defaults: enabled=false, rolloutPct=0).
- `updateFlag(key, { enabled?, rolloutPct?, name?, description? })` — patch fields.
- `setAudience(key, type, value, mode)` — upsert audience rule.
- `removeAudience(key, type, value)` — delete audience rule.
- `setSchedule(key, startAt, endAt?, recurring?, timezone?)` — add schedule window.
- `setRollout(key, pct)` — deactivate previous active rollouts + create a new active rollout with a fresh salt (so changing the percentage re-buckets users).
- `invalidateCache(key?)` — clears cache.
- `seedDefaults()` — idempotent: walks `DEFAULT_FLAGS` (10 flags: meeting_verification, lotteries, swaps, magic_links, oauth_google, oauth_apple, oauth_github, payswap-sandbox, ai_recommendations, new_meeting_verification, wallet_reconciliation_v2), skips existing keys.
- Singleton: `export const featureFlags = new FeatureFlagService()`.

**`src/lib/feature-flags/index.ts`** — barrel.

### I2 — Feature Flag API

**`src/app/api/admin/feature-flags/route.ts`** — UPDATED to use the new service:
- `GET` — list all flags (now returns audiences, schedules, rollouts too).
- `PATCH` — backward-compatible: still accepts `{ key, enabled }` (legacy), ALSO accepts `{ key, rolloutPct, name, description }` for the richer feature-set. Routes through `featureFlags.updateFlag()`. Preserves the existing audit log + event bus writes.
- `POST` — new: create a flag (admin only).
- Permission: `admin.featureflags.manage` (unchanged).

**`src/app/api/feature-flags/route.ts`** — NEW client endpoint:
- `GET /api/feature-flags?keys=a,b,c&userId=X&role=Y&country=GH` — bulk resolve.
- Returns `{ flags: { a: true, b: false, c: true } }`.
- Auth: requires an authenticated session (the flags resolved depend on the user's id / role / country — anonymous users get the global baseline).
- Context: prefers the URL query (admin / debug), falls back to the authenticated session.

### Prisma Schema

Updated BOTH `prisma/schema.prisma` (SQLite) and `prisma/schema.postgres.prisma` (PostgreSQL) in sync:

- **`FeatureFlag`** — REPLACED the simple model with the richer version:
  - Added `name` (defaults to `""` for backward compat).
  - Added `createdAt` (was only `updatedAt`).
  - Kept `config` as a legacy JSON field (for arbitrary extras).
  - Added relations: `rollouts`, `audiences`, `schedules` (cascade delete).
- **`FeatureRollout`** — `{ id, flagId, pct, salt, active, createdAt }`. Unique constraint via `flagId + active=true` enforced by `setRollout()` (deactivates previous before inserting new). `salt` defaults to a cuid for consistent bucketing.
- **`FeatureAudience`** — `{ id, flagId, type, value, mode, createdAt }`. Unique constraint `[flagId, type, value]`.
- **`FeatureSchedule`** — `{ id, flagId, startAt, endAt?, recurring?, timezone, createdAt }`.
- **`Policy`** — `{ id, key (unique), name, description?, category, type, value? (nullable for defaultValue fallback), defaultValue, version, active, createdAt, updatedAt, overrides, auditLogs }`. Index on `[category, active]`.
- **`PolicyOverride`** — `{ id, policyId, scope, scopeValue?, value, reason?, createdBy?, createdAt }`. Unique `[policyId, scope, scopeValue]`. Index `[policyId, scope]`.
- **`PolicyAuditLog`** — `{ id, policyId, action, version, before?, after?, actorId?, reason?, createdAt }`. Index `[policyId, createdAt]`.

Ran `bun run db:push` to sync the dev SQLite DB. Ran `npx prisma validate --schema prisma/schema.postgres.prisma` to confirm the PostgreSQL schema is also valid (synced).

### Seed Wiring

Updated `seed/index.ts`:
- Added imports for `policyEngine` and `featureFlags`.
- Added `policyEngine.seedDefaults()` and `featureFlags.seedDefaults()` calls at the START of `main()`, BEFORE the `existing > 0` user-count check. This ensures policies + flags are seeded on existing dev DBs that pre-date the migration (both `seedDefaults()` calls are no-ops if rows already exist).
- Changed the existing inline `db.featureFlag.create` loop to `db.featureFlag.upsert` (idempotent — preserves the legacy `description` text + `enabled` overrides without failing on the now-pre-seeded keys).

Verified via `bun run seed/index.ts`:
- `[policy] seeded defaults {"count":37}` — all 37 default policies inserted.
- `[feature-flags] seeded defaults {"count":4}` — the 4 new flags (payswap-sandbox, ai_recommendations, new_meeting_verification, wallet_reconciliation_v2) inserted (the other 7 were already in the dev DB).
- `Seed skipped — 21 users already exist.` — existing demo data untouched.

### .env.example

Added a new `# ─── Redis ───────────────────────────────────────────────────────────────────` section after the existing Queue/Workers block, documenting:
- The blank-means-memory-fallback contract.
- The production requirement.
- The 5 subsystems that transparently switch to Redis: cache, rate limiter, lock, presence, OTP.

### Wiring into Existing Systems

- `src/lib/policy/cache.ts` uses `getCacheAsync()` from `@/lib/redis` for L2.
- `src/lib/feature-flags/cache.ts` uses `getCacheAsync()` from `@/lib/redis` for L2.
- `src/lib/api/middleware.ts` rate limiter LEFT AS-IS (the existing in-memory sliding window is not trivially swappable to the new fixed-window Redis limiter — that's a future migration task; the infrastructure is ready).

## Verification

### Smoke tests (all passed)

**Policy Engine** (`bun run ./test-policy.ts`):
- `payment.platformFeePct = 10` (default value)
- `rating.payoutMap` parses to the JSON array
- `getMany(['partner.maxSubscribers', 'meeting.minDistanceM', 'recommendation.weights'])` returns correct typed values
- Override resolution: `setOverride(payment.platformFeePct, country, GH, 5)` → GH fee = 5, default fee = 10
- Audit log: `getHistory` returns 2 entries (created + overridden)
- `set` updates value: `set(payment.platformFeePct, 99)` → 99
- `removeOverride` falls back to base value: 99

**Feature Flags + Rate Limiter + Lock** (`bun run ./test-ff.ts`):
- `meeting_verification = true`, `ai_recommendations = false`
- Rate limiter: 5 requests allowed, 6th denied (with retryAfter)
- Distributed lock `withLock` acquires + runs function + releases

**Presence + OTP** (`bun run ./test-presence.ts`):
- `setOnline('user-1')` → `isOnline('user-1') = true`
- `getOnlineUsers()` returns `['user-1', 'user-2']`
- `setTyping` → `getTyping` returns `['user-1']`
- `incrementUnread` × 3 → `getUnread = 3`; after `clearUnread` → 0
- `verifyOtp` wrong → false; right → true; right again (consumed) → false
- `consumeMagicLink` returns email; consuming again returns null (one-time-use)

### API endpoint smoke tests

- `GET /api/health` → 200 `{"status":"ok",...}`
- `GET /api/readiness` → 200 `{"status":"ready","checks":{"db":"ok","storage":"ok"},"latencyMs":9,...}`
- `GET /api/feature-flags?keys=ai_recommendations,meeting_verification,payswap-sandbox,swaps,magic_links` → `{"flags":{"ai_recommendations":false,"meeting_verification":true,"payswap-sandbox":false,"swaps":true,"magic_links":true}}`
- `GET /api/admin/policies` → 401 `{"error":"Authentication required."}` (correct — admin endpoint requires auth)

### Final verification

- `cd /home/z/my-project && bun run db:push 2>&1 | tail -5` → schema in sync (Prisma Client generated).
- `cd /home/z/my-project && bun run lint 2>&1 | tail -10` → EXIT=0 (0 errors, 0 warnings).
- `cd /home/z/my-project && npx vitest run 2>&1 | tail -10` → **Test Files 6 passed (6) | Tests 81 passed (81) | Duration 42.57s** (no regressions).
- `curl -s http://localhost:3000/api/health` → 200.

## Stage Summary

### Artifacts created (all server-side, no test code in src/):

**Redis abstraction (I3):**
- `src/lib/redis/client.ts` — ioredis singleton (lazy, with graceful fallback to null).
- `src/lib/redis/cache.ts` — `Cache` interface + `MemoryCache` + `RedisCache` + `getCache/getCacheAsync` singletons.
- `src/lib/redis/rate-limiter.ts` — `RateLimiter` interface + `MemoryRateLimiter` + `RedisRateLimiter` + `rateLimit` convenience.
- `src/lib/redis/lock.ts` — `DistributedLock` interface + `MemoryLock` + `RedisLock` (SET NX PX + Lua compare-and-del).
- `src/lib/redis/presence.ts` — online status, typing indicators, unread counts.
- `src/lib/redis/otp.ts` — OTP + magic-link storage (one-time-use).
- `src/lib/redis/index.ts` — barrel.

**Policy Engine (I1):**
- `src/lib/policy/types.ts` — TypeScript types.
- `src/lib/policy/defaults.ts` — 37 default policies across 12 categories.
- `src/lib/policy/cache.ts` — L1 + L2 cache (in-process Map + Redis via `getCacheAsync`).
- `src/lib/policy/engine.ts` — `PolicyEngine` class + `policyEngine` singleton.
- `src/lib/policy/index.ts` — barrel.
- `src/app/api/admin/policies/route.ts` — list/create/resolve.
- `src/app/api/admin/policies/[id]/route.ts` — detail/update/deactivate.
- `src/app/api/admin/policies/[id]/overrides/route.ts` — add/remove overrides.

**Feature Flag Platform (I2):**
- `src/lib/feature-flags/cache.ts` — L1 + L2 cache.
- `src/lib/feature-flags/service.ts` — `FeatureFlagService` + `featureFlags` singleton + `DEFAULT_FLAGS` (10 flags).
- `src/lib/feature-flags/index.ts` — barrel.
- `src/app/api/feature-flags/route.ts` — client bulk-resolve endpoint.
- `src/app/api/admin/feature-flags/route.ts` — UPDATED to use the new service (backward-compatible PATCH).

### Schema changes (both SQLite + PostgreSQL):
- `FeatureFlag` expanded (added `name`, `createdAt`, relations to `rollouts`/`audiences`/`schedules`).
- New: `FeatureRollout`, `FeatureAudience`, `FeatureSchedule`, `Policy`, `PolicyOverride`, `PolicyAuditLog`.

### Other:
- `seed/index.ts` — added `policyEngine.seedDefaults()` + `featureFlags.seedDefaults()` at the start of `main()`; converted inline `db.featureFlag.create` loop to `upsert` for idempotency.
- `.env.example` — added Redis section documenting the 5 subsystems that transparently switch.

### Constraints honored:
- **No existing functionality broken**: all 81 tests still pass, lint=0, build healthy, /api/health=200, /api/readiness=200.
- **Adding infrastructure, not replacing working code paths**: the existing `AppConfig` model + `src/lib/api/middleware.ts` rate limiter are untouched (future migration tasks will move callers to the Policy Engine + Redis rate limiter).
- **Server-only**: all new modules are server-only (no `'use client'` directives, all use Prisma / ioredis / Node APIs).
- **TypeScript strict**: all types are explicit; no `any` (except in the legacy `ApiContext.body` which was already there).
- **Prisma conventions**: schema primitive types are not lists; schema is in the `prisma` folder; `db` is imported from `@/lib/db`.

### Ready for downstream tasks:
- Future task: migrate `AppConfig` callers to use `policyEngine.get()` instead.
- Future task: migrate `src/lib/api/middleware.ts` rate limiter to use `getRateLimiter()` (the Redis fixed-window limiter is available — semantics change from sliding to fixed window, so the migration needs careful review).
- Future task: migrate OTP / magic-link storage in `src/lib/auth/*` to use the new `storeOtp` / `storeMagicLink` helpers.
- Future task: migrate chat presence to use the new `setOnline` / `setTyping` / `incrementUnread` helpers.
