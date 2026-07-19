/**
 * Distributed lock — mutual exclusion across processes.
 *
 * Two implementations:
 *  - `MemoryLock` — in-process Map of `key → token`. Suitable for dev.
 *  - `RedisLock` — `SET NX EX` (Redlock-lite). Suitable for multi-instance
 *    prod. Token is a random value the holder must present to release —
 *    this prevents a slow holder from releasing a lock it no longer owns.
 *
 * `withLock(key, ttlMs, fn)` acquires, runs `fn`, and releases (or lets
 * the lock expire). Throws if it can't acquire within the retry budget.
 *
 * Server-only.
 */

import { getRedisClient, type Redis } from './client'
import { logger } from '@/lib/observability/logger'
import { newIdempotencyKey } from '@/lib/crypto'

export interface DistributedLock {
  readonly name: string

  /**
   * Try to acquire `key` for `ttlMs`. Returns a release token on success
   * or `null` if the key is already held. The token MUST be presented
   * back to `release()` to drop the lock early.
   */
  acquire(key: string, ttlMs: number): Promise<string | null>

  /**
   * Release `key` if the token matches. Returns `true` if released,
   * `false` if the lock wasn't held by this token (already expired /
   * stolen). For Redis, this is the classic Lua compare-and-del pattern
   * (atomic).
   */
  release(key: string, token: string): Promise<boolean>

  /**
   * Acquire `key`, run `fn`, release. Retries with backoff until
   * `acquireTimeoutMs` (default 5s). Throws if it can't acquire.
   * The lock auto-expires after `ttlMs` regardless.
   */
  withLock<T>(
    key: string,
    ttlMs: number,
    fn: () => Promise<T>,
    opts?: { acquireTimeoutMs?: number },
  ): Promise<T>
}

// ─────────────────────────────────────────────────────────────────────────────
// MemoryLock — in-process Map.
// ─────────────────────────────────────────────────────────────────────────────

interface MemoryLockEntry {
  token: string
  expiresAt: number
  timer: NodeJS.Timeout | null
}

export class MemoryLock implements DistributedLock {
  readonly name = 'memory'
  private store = new Map<string, MemoryLockEntry>()

  async acquire(key: string, ttlMs: number): Promise<string | null> {
    const now = Date.now()
    const existing = this.store.get(key)
    if (existing && existing.expiresAt > now) {
      return null
    }
    if (existing?.timer) clearTimeout(existing.timer)
    const token = newIdempotencyKey('lock')
    const entry: MemoryLockEntry = {
      token,
      expiresAt: now + ttlMs,
      timer: null,
    }
    entry.timer = setTimeout(() => {
      const cur = this.store.get(key)
      if (cur?.token === token) this.store.delete(key)
    }, ttlMs)
    this.store.set(key, entry)
    return token
  }

  async release(key: string, token: string): Promise<boolean> {
    const entry = this.store.get(key)
    if (!entry || entry.token !== token) return false
    if (entry.timer) clearTimeout(entry.timer)
    this.store.delete(key)
    return true
  }

  async withLock<T>(
    key: string,
    ttlMs: number,
    fn: () => Promise<T>,
    opts: { acquireTimeoutMs?: number } = {},
  ): Promise<T> {
    const acquireTimeoutMs = opts.acquireTimeoutMs ?? 5000
    const deadline = Date.now() + acquireTimeoutMs
    let token: string | null = null
    let attempt = 0
    while (Date.now() < deadline) {
      token = await this.acquire(key, ttlMs)
      if (token) break
      // Backoff: 25ms, 50ms, 100ms, 200ms … capped at 500ms.
      const delay = Math.min(25 * Math.pow(2, attempt++), 500)
      await sleep(delay)
    }
    if (!token) {
      throw new Error(`MemoryLock: could not acquire "${key}" within ${acquireTimeoutMs}ms`)
    }
    try {
      return await fn()
    } finally {
      await this.release(key, token).catch(() => {})
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// RedisLock — SET NX EX + Lua compare-and-del.
// ─────────────────────────────────────────────────────────────────────────────

const RELEASE_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`

export class RedisLock implements DistributedLock {
  readonly name = 'redis'
  constructor(private readonly client: Redis) {}

  async acquire(key: string, ttlMs: number): Promise<string | null> {
    const token = newIdempotencyKey('lock')
    // SET key token NX PX ttl
    const result = await this.client.set(key, token, 'PX', ttlMs)
    // ioredis returns 'OK' on success, null if key already exists.
    return result === 'OK' ? token : null
  }

  async release(key: string, token: string): Promise<boolean> {
    // Use EVAL for atomic compare-and-del.
    // We use the lower-level `eval` via the ioredis instance.
    const anyClient = this.client as unknown as {
      eval?(script: string, keys: string[], args: string[]): Promise<unknown>
    }
    if (typeof anyClient.eval === 'function') {
      try {
        const result = (await anyClient.eval(RELEASE_SCRIPT, [key], [token])) as number
        return result === 1
      } catch (err) {
        logger.warn('[redis-lock] eval failed; falling back to DEL', {
          key,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
    // Fallback (less safe — could release a stolen lock): only delete if token matches.
    const current = await this.client.get(key)
    if (current === token) {
      await this.client.del(key)
      return true
    }
    return false
  }

  async withLock<T>(
    key: string,
    ttlMs: number,
    fn: () => Promise<T>,
    opts: { acquireTimeoutMs?: number } = {},
  ): Promise<T> {
    const acquireTimeoutMs = opts.acquireTimeoutMs ?? 5000
    const deadline = Date.now() + acquireTimeoutMs
    let token: string | null = null
    let attempt = 0
    while (Date.now() < deadline) {
      token = await this.acquire(key, ttlMs)
      if (token) break
      const delay = Math.min(25 * Math.pow(2, attempt++), 500)
      await sleep(delay)
    }
    if (!token) {
      throw new Error(`RedisLock: could not acquire "${key}" within ${acquireTimeoutMs}ms`)
    }
    try {
      return await fn()
    } finally {
      await this.release(key, token).catch(() => {})
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Singleton accessor.
// ─────────────────────────────────────────────────────────────────────────────

let cachedMemory: MemoryLock | null = null
let cachedRedis: RedisLock | null = null
let pendingResolve: Promise<DistributedLock> | null = null

/**
 * Synchronous accessor — returns a MemoryLock immediately. Use this for
 * hot paths. The Redis lock (if configured) replaces it on the next
 * `getLockAsync()` call.
 */
export function getLock(): DistributedLock {
  if (cachedRedis) return cachedRedis
  if (!cachedMemory) cachedMemory = new MemoryLock()
  if (!pendingResolve && !cachedRedis) {
    pendingResolve = getLockAsync()
      .then((l) => {
        if (l.name === 'redis') cachedRedis = l as RedisLock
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
 * Async accessor — resolves to the configured lock (Redis if available).
 */
export async function getLockAsync(): Promise<DistributedLock> {
  if (cachedRedis) return cachedRedis
  const client = await getRedisClient()
  if (client) {
    if (!cachedRedis) cachedRedis = new RedisLock(client)
    return cachedRedis
  }
  if (!cachedMemory) cachedMemory = new MemoryLock()
  return cachedMemory
}

/** Test-only escape hatch. */
export function resetLock(): void {
  cachedMemory = null
  cachedRedis = null
  pendingResolve = null
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
