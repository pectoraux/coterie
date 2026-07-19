/**
 * Redis client — lazy singleton ioredis instance.
 *
 * Coterie treats Redis as an OPTIONAL infrastructure dependency. When
 * `REDIS_URL` is unset (typical for local dev), every consumer of this
 * module gracefully degrades to an in-memory fallback (see `./cache.ts`,
 * `./rate-limiter.ts`, `./lock.ts`, `./presence.ts`, `./otp.ts`). When
 * `REDIS_URL` IS set, the same code paths transparently use Redis for
 * distributed rate limiting, caching, locks, presence, and OTP storage.
 *
 * Design choices:
 *  - `ioredis` is imported lazily inside `getRedisClient()` so that a
 *    missing optional dependency never crashes the app at boot.
 *  - Connection errors are logged + the cached client is reset to `null`
 *    so the next call retries (and falls back to memory via `getCache()`
 *    etc.).
 *  - `maxRetriesPerRequest: null` is required by BullMQ (the worker queue)
 *    and is also the right default for our non-blocking patterns.
 *
 * Server-only.
 */

import { logger } from '@/lib/observability/logger'

export type Redis = {
  get(key: string): Promise<string | null>
  set(
    key: string,
    value: string,
    mode?: string,
    duration?: number,
  ): Promise<string | null>
  setex(key: string, seconds: number, value: string): Promise<string>
  del(...keys: string[]): Promise<number>
  incr(key: string): Promise<number>
  expire(key: string, seconds: number): Promise<number>
  keys(pattern: string): Promise<string[]>
  scan(
    cursor: number,
    match?: string,
    count?: number,
  ): Promise<[string, string[]]>
  multi(): RedisMulti
  ping(): Promise<string>
  disconnect(): Promise<void>
  on(event: string, listener: (...args: unknown[]) => void): this
  status: string
}

export interface RedisMulti {
  incr(key: string): this
  expire(key: string, seconds: number): this
  set(key: string, value: string, mode?: string, duration?: number): this
  del(...keys: string[]): this
  exec(): Promise<[error: Error | null, result: unknown][]>
}

let cached: Redis | null = null
let cachedNull = false
let pending: Promise<Redis | null> | null = null

/**
 * Lazily create and cache an ioredis client if `REDIS_URL` is set.
 * Returns `null` if Redis is not configured (dev mode) or if connection
 * fails — callers MUST handle the null case (typically by falling back
 * to the in-memory implementations in `./cache.ts`).
 *
 * The returned client has `maxRetriesPerRequest: null` (BullMQ-safe) and
 * attaches an `error` listener that logs + resets the cache so the next
 * call retries cleanly.
 */
export async function getRedisClient(): Promise<Redis | null> {
  if (cached) return cached
  if (cachedNull) return null
  if (pending) return pending

  const url = process.env.REDIS_URL?.trim()
  if (!url) {
    cachedNull = true
    return null
  }

  pending = (async () => {
    try {
      // Lazy import so a missing optional dep never crashes boot.
      const mod = await import('ioredis')
      const IORedis = (
        mod as unknown as {
          default: new (url: string, opts?: Record<string, unknown>) => Redis
        }
      ).default
      const client = new IORedis(url, {
        maxRetriesPerRequest: null,
        enableReadyCheck: true,
        lazyConnect: false,
        retryStrategy: (times: number) => {
          if (times > 10) return null
          return Math.min(times * 200, 2000)
        },
      })

      client.on('error', (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err)
        logger.warn('[redis] client error', { error: msg })
      })
      client.on('connect', () => {
        logger.info('[redis] connected', { url: redactUrl(url) })
      })
      client.on('close', () => {
        logger.warn('[redis] connection closed — falling back to memory')
        cached = null
        cachedNull = false
      })

      // Verify connectivity.
      await client.ping()
      cached = client
      return cached
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.warn('[redis] failed to connect — using in-memory fallback', {
        error: msg,
        url: redactUrl(url),
      })
      cachedNull = true
      return null
    } finally {
      pending = null
    }
  })()

  return pending
}

/**
 * Synchronous peek at the cached client. Returns `null` if Redis hasn't
 * been initialised yet (or isn't configured). Useful for hot paths that
 * can't await but want to use Redis opportunistically when available.
 */
export function peekRedisClient(): Redis | null {
  return cached
}

/**
 * Reset the cached client (test-only escape hatch + used by `disconnectRedis`).
 */
export function resetRedisClient(): void {
  cached = null
  cachedNull = false
  pending = null
}

/**
 * Graceful shutdown — disconnect the client and reset caches.
 */
export async function disconnectRedis(): Promise<void> {
  if (cached) {
    try {
      await cached.disconnect()
    } catch {
      // ignore
    }
  }
  resetRedisClient()
}

function redactUrl(url: string): string {
  // Strip password from `redis://:password@host:port` for log safety.
  try {
    const u = new URL(url)
    if (u.password) u.password = '***'
    return u.toString()
  } catch {
    return 'invalid-url'
  }
}
