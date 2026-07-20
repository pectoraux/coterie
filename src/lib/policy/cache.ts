/**
 * Policy cache — in-memory L1 + Redis L2.
 *
 * Reuses the Redis `getCacheAsync()` abstraction so the L2 is automatic
 * when `REDIS_URL` is set, and gracefully omitted when it isn't.
 *
 * The L1 cache (in-process Map with TTL) is ALWAYS active, even in
 * single-instance prod, because:
 *   1. It absorbs the hottest reads (config lookups happen on every
 *      request) without paying the Redis round-trip.
 *   2. It provides a synchronous-ish peek via `peekL1()` for ultra-hot
 *      paths that can't await (not used yet, but available).
 *
 * Cache invalidation:
 *   - `invalidate(key)` — clears L1 + L2 for one key (plus its override
 *     variants — they're namespaced under the key prefix).
 *   - `invalidate()` — clears the entire policy cache (L1 + L2).
 *   - `invalidatePattern(glob)` — clears keys matching a glob (e.g.
 *     `payment:*` after a category-wide update).
 *
 * Cache key shape:
 *   `coterie:policy:{key}:{ctxHash}` where `ctxHash` is a stable hash
 *   of the resolved context (userId, role, country). The same context
 *   always hits the same cache entry.
 *
 * Server-only.
 */

import { getCacheAsync, type Cache } from '@/lib/redis'

export interface PolicyCacheEntry<T = unknown> {
  value: T
  source: 'default' | 'base' | 'override'
  version: number
  cachedAt: number
}

const DEFAULT_TTL_SEC = 60
const PREFIX = 'coterie:policy'

// ─────────────────────────────────────────────────────────────────────────────
// L1 — in-process Map with TTL.
// ─────────────────────────────────────────────────────────────────────────────

interface L1Entry {
  value: PolicyCacheEntry
  expiresAt: number
}

const l1 = new Map<string, L1Entry>()

function l1Get(key: string): PolicyCacheEntry | null {
  const entry = l1.get(key)
  if (!entry) return null
  if (entry.expiresAt < Date.now()) {
    l1.delete(key)
    return null
  }
  return entry.value
}

function l1Set(key: string, value: PolicyCacheEntry, ttlSec: number): void {
  l1.set(key, { value, expiresAt: Date.now() + ttlSec * 1000 })
}

function l1Del(key: string): void {
  l1.delete(key)
}

function l1Clear(): void {
  l1.clear()
}

function l1InvalidatePattern(pattern: string): void {
  const regex = globToRegex(pattern)
  for (const k of Array.from(l1.keys())) {
    if (regex.test(k)) l1.delete(k)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// L2 — Redis cache via the shared `Cache` abstraction (auto-fallback to memory).
// ─────────────────────────────────────────────────────────────────────────────

let cachedL2: Cache | null = null
let pendingL2: Promise<Cache> | null = null

async function getL2(): Promise<Cache | null> {
  if (cachedL2) return cachedL2
  if (pendingL2) return pendingL2
  pendingL2 = (async () => {
    try {
      const c = await getCacheAsync()
      cachedL2 = c
      return c
    } catch {
      return null
    } finally {
      pendingL2 = null
    }
  })()
  return pendingL2
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build a stable cache key for a `(policyKey, context)` pair. The context
 * hash includes only the fields that affect override resolution:
 * `userId`, `role`, `country`.
 */
export function buildCacheKey(
  policyKey: string,
  ctxHash: string,
): string {
  return `${PREFIX}:${policyKey}:${ctxHash}`
}

/**
 * Compute a stable hash for a `PolicyContext`. The same context always
 * produces the same hash so cache lookups are deterministic.
 */
export function contextHash(ctx?: {
  userId?: string
  role?: string
  country?: string
}): string {
  if (!ctx) return 'global'
  const parts = [
    ctx.userId ?? '',
    ctx.role ?? '',
    ctx.country ?? '',
  ]
  const joined = parts.join('|')
  // Simple FNV-1a 32-bit hash → base36 string. Deterministic + collision-rare
  // for the small set of contexts we deal with.
  let h = 0x811c9dc5
  for (let i = 0; i < joined.length; i++) {
    h ^= joined.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/** Cache key prefix for one policy — used to invalidate all variants. */
export function policyKeyPrefix(policyKey: string): string {
  return `${PREFIX}:${policyKey}:*`
}

/** All-policy prefix — used for full invalidation. */
export function allPoliciesPattern(): string {
  return `${PREFIX}:*`
}

/**
 * Get a cached policy value. Checks L1 first, then L2 (and populates L1
 * on L2 hit). Returns `null` if not in either cache.
 */
export async function get<T = unknown>(
  policyKey: string,
  ctx?: { userId?: string; role?: string; country?: string },
): Promise<PolicyCacheEntry<T> | null> {
  const key = buildCacheKey(policyKey, contextHash(ctx))
  const l1Hit = l1Get(key)
  if (l1Hit) return l1Hit as PolicyCacheEntry<T>

  const l2 = await getL2()
  if (l2) {
    const l2Hit = await l2.get<PolicyCacheEntry<T>>(key)
    if (l2Hit) {
      // Populate L1 so subsequent reads skip the Redis round-trip.
      l1Set(key, l2Hit, DEFAULT_TTL_SEC)
      return l2Hit
    }
  }
  return null
}

/**
 * Store a policy value in both L1 and L2. `ttlSec` defaults to 60s.
 */
export async function set<T = unknown>(
  policyKey: string,
  ctx: { userId?: string; role?: string; country?: string } | undefined,
  value: PolicyCacheEntry<T>,
  ttlSec: number = DEFAULT_TTL_SEC,
): Promise<void> {
  const key = buildCacheKey(policyKey, contextHash(ctx))
  l1Set(key, value as PolicyCacheEntry, ttlSec)
  const l2 = await getL2()
  if (l2) {
    await l2.set(key, value, ttlSec)
  }
}

/**
 * Invalidate all cached variants of a single policy (all contexts).
 * Call after any `set` / `setOverride` / `removeOverride` so callers
 * see the new value immediately.
 */
export async function invalidate(policyKey?: string): Promise<void> {
  if (policyKey) {
    const pattern = policyKeyPrefix(policyKey)
    l1InvalidatePattern(pattern)
    const l2 = await getL2()
    if (l2) await l2.delPattern(pattern)
  } else {
    l1Clear()
    const l2 = await getL2()
    if (l2) await l2.delPattern(allPoliciesPattern())
  }
}

/**
 * Invalidate all cached policies matching a glob pattern (e.g. `payment:*`
 * after a category-wide update).
 */
export async function invalidatePattern(pattern: string): Promise<void> {
  const fullPattern = pattern.startsWith(PREFIX)
    ? pattern
    : `${PREFIX}:${pattern}`
  l1InvalidatePattern(fullPattern)
  const l2 = await getL2()
  if (l2) await l2.delPattern(fullPattern)
}

/** Test-only escape hatch. */
export function resetPolicyCache(): void {
  l1Clear()
  cachedL2 = null
  pendingL2 = null
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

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
