/**
 * Distributed rate limiter abstraction.
 *
 * Two implementations:
 *  - `MemoryRateLimiter` — in-process sliding window in a Map. Suitable
 *    for dev / single-instance prod.
 *  - `RedisRateLimiter` — fixed-window counter via Redis `INCR` + `EXPIRE`
 *    (atomic via MULTI). Suitable for multi-instance prod.
 *
 * `getRateLimiter()` returns whichever is appropriate. `rateLimit(...)` is
 * the convenience helper used by middleware.
 *
 * Server-only.
 */

import { getRedisClient } from './client'
import { getCacheAsync, type Cache } from './cache'

export interface RateLimitResult {
  /** True if the request is allowed under the limit. */
  allowed: boolean
  /** Remaining requests in the current window. */
  remaining: number
  /** Seconds until the caller may retry (0 if allowed). */
  retryAfter: number
}

export interface RateLimiter {
  readonly name: string
  /**
   * Check whether the request identified by `key` is allowed under
   * `limit` requests per `windowMs` window. Side-effecting: each call
   * increments the counter (whether or not the request is allowed).
   */
  check(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult>
}

// ─────────────────────────────────────────────────────────────────────────────
// MemoryRateLimiter — sliding window of timestamps per key.
// ─────────────────────────────────────────────────────────────────────────────

export class MemoryRateLimiter implements RateLimiter {
  readonly name = 'memory'
  private windows = new Map<string, number[]>()

  async check(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    const now = Date.now()
    const windowStart = now - windowMs
    const entries = (this.windows.get(key) ?? []).filter((t) => t > windowStart)

    if (entries.length >= limit) {
      const oldest = entries.length > 0 ? Math.min(...entries) : now
      const retryAfterSec = Math.max(
        1,
        Math.ceil((oldest + windowMs - now) / 1000),
      )
      // We don't push the rejected timestamp — the window won't grow.
      this.windows.set(key, entries)
      return {
        allowed: false,
        remaining: 0,
        retryAfter: retryAfterSec,
      }
    }

    entries.push(now)
    this.windows.set(key, entries)
    return {
      allowed: true,
      remaining: Math.max(0, limit - entries.length),
      retryAfter: 0,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// RedisRateLimiter — fixed-window counter via INCR + EXPIRE.
// ─────────────────────────────────────────────────────────────────────────────

export class RedisRateLimiter implements RateLimiter {
  readonly name = 'redis'
  constructor(private readonly cache: Cache) {}

  async check(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    const ttlSec = Math.max(1, Math.ceil(windowMs / 1000))
    const count = await this.cache.incr(key, ttlSec)
    if (count > limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfter: ttlSec,
      }
    }
    return {
      allowed: true,
      remaining: Math.max(0, limit - count),
      retryAfter: 0,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Singleton accessor.
// ─────────────────────────────────────────────────────────────────────────────

let cachedMemory: MemoryRateLimiter | null = null
let cachedRedis: RedisRateLimiter | null = null
let pendingResolve: Promise<RateLimiter> | null = null

/**
 * Synchronous accessor — returns a MemoryRateLimiter immediately. Use
 * this for hot paths (middleware). The Redis limiter (if configured) is
 * initialised in the background and replaces the memory limiter on the
 * next `getRateLimiterAsync()` call.
 */
export function getRateLimiter(): RateLimiter {
  if (cachedRedis) return cachedRedis
  if (!cachedMemory) cachedMemory = new MemoryRateLimiter()
  if (!pendingResolve && !cachedRedis) {
    pendingResolve = getRateLimiterAsync()
      .then((rl) => {
        if (rl.name === 'redis') cachedRedis = rl as RedisRateLimiter
      })
      .catch(() => {
        /* keep memory fallback */
      })
      .finally(() => {
        pendingResolve = null
      })
  }
  return cachedMemory
}

/**
 * Async accessor — resolves to the configured limiter (Redis if available).
 */
export async function getRateLimiterAsync(): Promise<RateLimiter> {
  if (cachedRedis) return cachedRedis
  const client = await getRedisClient()
  if (client) {
    if (!cachedRedis) {
      const cache = await getCacheAsync()
      cachedRedis = new RedisRateLimiter(cache)
    }
    return cachedRedis
  }
  if (!cachedMemory) cachedMemory = new MemoryRateLimiter()
  return cachedMemory
}

/**
 * Convenience helper — check + return result. Throws nothing; callers
 * decide what to do with `allowed`.
 *
 * @example
 *   const r = await rateLimit(`signin:${ip}`, 10, 60_000)
 *   if (!r.allowed) return new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': String(r.retryAfter) } })
 */
export async function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  const limiter = getRateLimiter()
  return limiter.check(key, limit, windowMs)
}

/** Test-only escape hatch. */
export function resetRateLimiter(): void {
  cachedMemory = null
  cachedRedis = null
  pendingResolve = null
}
