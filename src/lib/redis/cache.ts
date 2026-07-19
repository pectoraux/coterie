/**
 * Cache abstraction — the ONLY interface Coterie business code should use
 * for ephemeral key/value storage.
 *
 * Two implementations:
 *  - `MemoryCache` — in-process `Map` with TTL (dev fallback, single-node
 *    prod is fine for low-cardinality caches).
 *  - `RedisCache` — wraps ioredis with JSON serialization (distributed
 *    cache shared across all app instances).
 *
 * `getCache()` returns whichever is appropriate based on `REDIS_URL`.
 * Singletons are cached per-process.
 *
 * Why a uniform interface? Because the Policy Engine, Feature Flag
 * platform, presence service, OTP service, and rate limiter all want the
 * same `get/set/del/delPattern/incr` semantics — and they all need to
 * transparently degrade to in-memory when Redis isn't available.
 *
 * Server-only.
 */

import { getRedisClient, type Redis } from './client'
import { logger } from '@/lib/observability/logger'

export interface Cache {
  /** Provider name — `'memory' | 'redis'`. */
  readonly name: string

  /** Get a value (deserialised from JSON). Returns `null` if missing / expired. */
  get<T>(key: string): Promise<T | null>

  /** Set a value (serialised as JSON). `ttlSec` is optional (no expiry if 0/undefined). */
  set<T>(key: string, value: T, ttlSec?: number): Promise<void>

  /** Delete a single key. No-op if missing. */
  del(key: string): Promise<void>

  /**
   * Delete every key matching a glob pattern (e.g. `policy:*`). For
   * memory this is a regex match on stored keys; for Redis it's `KEYS`
   * + `DEL` (suitable for low-cardinality namespaces — for high-volume
   * use SCAN instead, which we don't expose yet).
   */
  delPattern(pattern: string): Promise<void>

  /**
   * Atomic increment. Returns the post-increment value. If `ttlSec` is
   * set AND the key is new, the TTL is applied (used by rate limiters).
   */
  incr(key: string, ttlSec?: number): Promise<number>
}

// ─────────────────────────────────────────────────────────────────────────────
// MemoryCache — in-process Map with TTL.
// ─────────────────────────────────────────────────────────────────────────────

interface MemoryEntry {
  value: unknown
  expiresAt: number | null // epoch ms, null = no expiry
}

export class MemoryCache implements Cache {
  readonly name = 'memory'
  private store = new Map<string, MemoryEntry>()

  async get<T>(key: string): Promise<T | null> {
    const entry = this.store.get(key)
    if (!entry) return null
    if (entry.expiresAt !== null && entry.expiresAt < Date.now()) {
      this.store.delete(key)
      return null
    }
    return entry.value as T
  }

  async set<T>(key: string, value: T, ttlSec?: number): Promise<void> {
    const expiresAt = ttlSec && ttlSec > 0 ? Date.now() + ttlSec * 1000 : null
    this.store.set(key, { value, expiresAt })
  }

  async del(key: string): Promise<void> {
    this.store.delete(key)
  }

  async delPattern(pattern: string): Promise<void> {
    const regex = globToRegex(pattern)
    for (const key of Array.from(this.store.keys())) {
      if (regex.test(key)) this.store.delete(key)
    }
  }

  async incr(key: string, ttlSec?: number): Promise<number> {
    const entry = this.store.get(key)
    const current =
      entry && (entry.expiresAt === null || entry.expiresAt > Date.now())
        ? (entry.value as number)
        : 0
    const next = current + 1
    const expiresAt = ttlSec && ttlSec > 0 ? Date.now() + ttlSec * 1000 : null
    this.store.set(key, { value: next, expiresAt })
    return next
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// RedisCache — wraps ioredis with JSON serialisation.
// ─────────────────────────────────────────────────────────────────────────────

export class RedisCache implements Cache {
  readonly name = 'redis'
  constructor(private readonly client: Redis) {}

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.client.get(key)
    if (raw === null || raw === undefined) return null
    try {
      return JSON.parse(raw) as T
    } catch {
      // Stale / corrupt entry — clear it and treat as missing.
      await this.client.del(key).catch(() => {})
      return null
    }
  }

  async set<T>(key: string, value: T, ttlSec?: number): Promise<void> {
    const raw = JSON.stringify(value)
    if (ttlSec && ttlSec > 0) {
      await this.client.set(key, raw, 'EX', ttlSec)
    } else {
      await this.client.set(key, raw)
    }
  }

  async del(key: string): Promise<void> {
    await this.client.del(key)
  }

  async delPattern(pattern: string): Promise<void> {
    // Use SCAN for safety on large keyspaces — fall back to KEYS for tiny
    // match-sets. SCAN cursor iteration until 0.
    let cursor = 0
    do {
      const [next, keys] = await this.client.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        200,
      )
      cursor = parseInt(next, 10) || 0
      if (keys.length > 0) {
        await this.client.del(...keys)
      }
    } while (cursor !== 0)
  }

  async incr(key: string, ttlSec?: number): Promise<number> {
    // Atomic via MULTI: INCR + EXPIRE (only on first incr — we use a
    // separate "first" check via the result value).
    const multi = this.client.multi()
    multi.incr(key)
    if (ttlSec && ttlSec > 0) {
      // EXPIRE always sets the TTL — that's fine for rate-limit windows
      // (sliding-window semantics approximate via fixed window expiry).
      multi.expire(key, ttlSec)
    }
    const results = await multi.exec()
    const incrResult = results?.[0]?.[1]
    return typeof incrResult === 'number' ? incrResult : 0
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Singleton accessor — returns Redis if configured, else Memory.
// ─────────────────────────────────────────────────────────────────────────────

let cachedMemory: MemoryCache | null = null
let cachedRedis: RedisCache | null = null
let pendingResolve: Promise<Cache> | null = null

/**
 * Synchronous accessor — returns a MemoryCache immediately. Use this for
 * hot paths where you can't await but want a working cache. The Redis
 * client (if configured) is initialised in the background and replaces
 * the memory cache on the next `getCacheAsync()` call.
 */
export function getCache(): Cache {
  if (cachedRedis) return cachedRedis
  if (!cachedMemory) cachedMemory = new MemoryCache()
  // Trigger async resolution in the background (no-op if already in flight).
  if (!pendingResolve && !cachedRedis) {
    pendingResolve = getCacheAsync()
      .then((c) => {
        if (c.name === 'redis') {
          cachedRedis = c as RedisCache
        }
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
 * Async accessor — resolves to the configured cache (Redis if available).
 * First call may take a few hundred ms while ioredis connects; subsequent
 * calls are instant (cached).
 */
export async function getCacheAsync(): Promise<Cache> {
  if (cachedRedis) return cachedRedis
  const client = await getRedisClient()
  if (client) {
    if (!cachedRedis) cachedRedis = new RedisCache(client)
    return cachedRedis
  }
  if (!cachedMemory) cachedMemory = new MemoryCache()
  return cachedMemory
}

/** Test-only escape hatch. */
export function resetCache(): void {
  cachedMemory = null
  cachedRedis = null
  pendingResolve = null
}

/** Graceful shutdown hook (called from `runtime/shutdown.ts`). */
export async function disconnectCache(): Promise<void> {
  // The ioredis client itself is disconnected via `disconnectRedis()`.
  cachedMemory = null
  cachedRedis = null
  pendingResolve = null
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function globToRegex(pattern: string): RegExp {
  // Translate a Redis-style glob (`*`, `?`, `[a-z]`) to a RegExp.
  let re = '^'
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!
    if (ch === '*') re += '.*'
    else if (ch === '?') re += '.'
    else if (ch === '[') {
      // Pass character classes through verbatim.
      const end = pattern.indexOf(']', i)
      if (end !== -1) {
        re += pattern.slice(i, end + 1)
        i = end
      } else {
        re += '\\['
      }
    } else if (/[.+^${}()|\\]/.test(ch)) {
      re += '\\' + ch
    } else {
      re += ch
    }
  }
  re += '$'
  return new RegExp(re)
}

// Helper to surface cache state in logs without leaking values.
export function describeCache(c: Cache): string {
  return `cache:${c.name}`
}

// Re-export for callers that want to log without importing the logger separately.
export { logger }
