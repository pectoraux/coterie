/**
 * Presence service — online status, typing indicators, unread counts.
 *
 * All operations go through the cache abstraction (`getCacheAsync()`),
 * which means they use Redis in prod and memory in dev — transparently.
 *
 * Key conventions (Redis keys, all prefixed with `coterie:presence:`):
 *   `coterie:presence:online:{userId}`          — SET with TTL 60s (refreshed by client ping).
 *   `coterie:presence:typing:{convId}:{userId}` — SET with TTL 5s.
 *   `coterie:presence:unread:{convId}:{userId}` — counter (INCR / DELETED on read).
 *
 * Server-only.
 */

import { getCacheAsync, type Cache } from './cache'

const ONLINE_TTL_SEC = 60
const TYPING_TTL_SEC = 5

const K = {
  online: (userId: string) => `coterie:presence:online:${userId}`,
  typing: (convId: string, userId: string) =>
    `coterie:presence:typing:${convId}:${userId}`,
  unread: (convId: string, userId: string) =>
    `coterie:presence:unread:${convId}:${userId}`,
  typingPrefix: (convId: string) =>
    `coterie:presence:typing:${convId}:*`,
  onlinePrefix: () => `coterie:presence:online:*`,
} as const

let cachedCache: Cache | null = null

async function cache(): Promise<Cache> {
  if (cachedCache) return cachedCache
  cachedCache = await getCacheAsync()
  return cachedCache
}

/** Test-only escape hatch. */
export function resetPresenceCache(): void {
  cachedCache = null
}

// ─────────────────────────────────────────────────────────────────────────────
// Online status
// ─────────────────────────────────────────────────────────────────────────────

/** Mark `userId` as online for the next 60s (refresh on each call). */
export async function setOnline(userId: string): Promise<void> {
  const c = await cache()
  await c.set(K.online(userId), { at: Date.now() }, ONLINE_TTL_SEC)
}

/** Mark `userId` as offline (immediate). */
export async function setOffline(userId: string): Promise<void> {
  const c = await cache()
  await c.del(K.online(userId))
}

/** True if `userId` has been active in the last 60s. */
export async function isOnline(userId: string): Promise<boolean> {
  const c = await cache()
  const v = await c.get<{ at: number }>(K.online(userId))
  return v !== null
}

/**
 * List all currently-online user ids. Scans the `online:*` keyspace.
 * Returns the userId portion of each key.
 */
export async function getOnlineUsers(): Promise<string[]> {
  const c = await cache()
  if (c.name === 'memory') {
    // MemoryCache — we can't enumerate keys directly through the Cache
    // interface, so we use the typed scan via delPattern semantics: but
    // we want to read, not delete. Use a typed introspection helper.
    return scanMemoryKeys(c, K.onlinePrefix()).map((k) => k.split(':').pop()!)
  }
  // Redis — use SCAN to find all online keys, then parse userIds.
  return scanRedisKeys(c, K.onlinePrefix())
}

// ─────────────────────────────────────────────────────────────────────────────
// Typing indicators
// ─────────────────────────────────────────────────────────────────────────────

/** Mark `userId` as typing in `conversationId` for the next 5s. */
export async function setTyping(
  conversationId: string,
  userId: string,
): Promise<void> {
  const c = await cache()
  await c.set(
    K.typing(conversationId, userId),
    { at: Date.now() },
    TYPING_TTL_SEC,
  )
}

/** List users currently typing in `conversationId`. */
export async function getTyping(conversationId: string): Promise<string[]> {
  const c = await cache()
  if (c.name === 'memory') {
    return scanMemoryKeys(c, K.typingPrefix(conversationId)).map((k) =>
      k.split(':').pop()!,
    )
  }
  return scanRedisKeys(c, K.typingPrefix(conversationId))
}

// ─────────────────────────────────────────────────────────────────────────────
// Unread counts
// ─────────────────────────────────────────────────────────────────────────────

/** Increment the unread count for `userId` in `conversationId`. Returns the new count. */
export async function incrementUnread(
  conversationId: string,
  userId: string,
): Promise<number> {
  const c = await cache()
  return c.incr(K.unread(conversationId, userId))
}

/** Reset unread count for `userId` in `conversationId` to 0. */
export async function clearUnread(
  conversationId: string,
  userId: string,
): Promise<void> {
  const c = await cache()
  await c.del(K.unread(conversationId, userId))
}

/** Get the current unread count for `userId` in `conversationId`. */
export async function getUnread(
  conversationId: string,
  userId: string,
): Promise<number> {
  const c = await cache()
  const v = await c.get<number>(K.unread(conversationId, userId))
  return typeof v === 'number' ? v : 0
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers — enumerate keys without exposing the underlying store.
// ─────────────────────────────────────────────────────────────────────────────

// We use a typed cast to peek at the MemoryCache store without breaking the
// Cache abstraction. This is intentional — presence enumeration is a
// legitimate use case, and the MemoryCache store is private to this package.
function scanMemoryKeys(cache: Cache, pattern: string): string[] {
  // The pattern is a glob like `coterie:presence:online:*`. Translate it
  // to a regex via the same logic MemoryCache uses internally.
  const regex = globToRegex(pattern)
  const mem = cache as unknown as {
    store?: Map<string, { value: unknown; expiresAt: number | null }>
  }
  const store = mem.store
  if (!store) return []
  const now = Date.now()
  const out: string[] = []
  for (const [key, entry] of store.entries()) {
    if (entry.expiresAt !== null && entry.expiresAt < now) continue
    if (regex.test(key)) out.push(key)
  }
  return out
}

async function scanRedisKeys(cache: Cache, pattern: string): Promise<string[]> {
  // We need SCAN; the Cache interface doesn't expose it directly. Reach
  // through to the underlying ioredis client via the RedisCache class.
  const redisCache = cache as unknown as {
    client?: {
      scan?: (
        cursor: number,
        match?: string,
        count?: number,
      ) => Promise<[string, string[]]>
    }
  }
  const client = redisCache.client
  if (!client || typeof client.scan !== 'function') return []
  const out: string[] = []
  let cursor = 0
  do {
    const [next, keys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 200)
    cursor = parseInt(next, 10) || 0
    for (const k of keys) {
      const parts = k.split(':')
      out.push(parts[parts.length - 1]!)
    }
  } while (cursor !== 0)
  return out
}

function globToRegex(pattern: string): RegExp {
  let re = '^'
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!
    if (ch === '*') re += '.*'
    else if (ch === '?') re += '.'
    else if (/[.+^${}()|\\]/.test(ch)) re += '\\' + ch
    else re += ch
  }
  re += '$'
  return new RegExp(re)
}
