/**
 * Feature Flag cache — in-memory L1 + Redis L2.
 *
 * Reuses the Redis `getCacheAsync()` abstraction so the L2 is automatic
 * when `REDIS_URL` is set, and gracefully omitted when it isn't.
 *
 * Cache key shape:
 *   `coterie:ff:{key}:{ctxHash}` where `ctxHash` is a stable hash of
 *   the resolved context (userId, role, country, appVersion).
 *
 * Server-only.
 */

import { getCacheAsync, type Cache } from '@/lib/redis'

export interface FeatureFlagCacheEntry {
  enabled: boolean
  cachedAt: number
}

const DEFAULT_TTL_SEC = 30
const PREFIX = 'coterie:ff'

// ─────────────────────────────────────────────────────────────────────────────
// L1 — in-process Map with TTL.
// ─────────────────────────────────────────────────────────────────────────────

interface L1Entry {
  value: FeatureFlagCacheEntry
  expiresAt: number
}

const l1 = new Map<string, L1Entry>()

function l1Get(key: string): FeatureFlagCacheEntry | null {
  const entry = l1.get(key)
  if (!entry) return null
  if (entry.expiresAt < Date.now()) {
    l1.delete(key)
    return null
  }
  return entry.value
}

function l1Set(key: string, value: FeatureFlagCacheEntry, ttlSec: number): void {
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
// L2 — Redis cache via the shared abstraction.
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

export interface FlagCtx {
  userId?: string
  role?: string
  country?: string
  appVersion?: string
}

export function buildCacheKey(flagKey: string, ctxHash: string): string {
  return `${PREFIX}:${flagKey}:${ctxHash}`
}

export function contextHash(ctx?: FlagCtx): string {
  if (!ctx) return 'global'
  const parts = [
    ctx.userId ?? '',
    ctx.role ?? '',
    ctx.country ?? '',
    ctx.appVersion ?? '',
  ]
  const joined = parts.join('|')
  let h = 0x811c9dc5
  for (let i = 0; i < joined.length; i++) {
    h ^= joined.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

export function flagKeyPrefix(flagKey: string): string {
  return `${PREFIX}:${flagKey}:*`
}

export function allFlagsPattern(): string {
  return `${PREFIX}:*`
}

export async function get(
  flagKey: string,
  ctx?: FlagCtx,
): Promise<FeatureFlagCacheEntry | null> {
  const key = buildCacheKey(flagKey, contextHash(ctx))
  const l1Hit = l1Get(key)
  if (l1Hit) return l1Hit

  const l2 = await getL2()
  if (l2) {
    const l2Hit = await l2.get<FeatureFlagCacheEntry>(key)
    if (l2Hit) {
      l1Set(key, l2Hit, DEFAULT_TTL_SEC)
      return l2Hit
    }
  }
  return null
}

export async function set(
  flagKey: string,
  ctx: FlagCtx | undefined,
  value: FeatureFlagCacheEntry,
  ttlSec: number = DEFAULT_TTL_SEC,
): Promise<void> {
  const key = buildCacheKey(flagKey, contextHash(ctx))
  l1Set(key, value, ttlSec)
  const l2 = await getL2()
  if (l2) await l2.set(key, value, ttlSec)
}

export async function invalidate(flagKey?: string): Promise<void> {
  if (flagKey) {
    const pattern = flagKeyPrefix(flagKey)
    l1InvalidatePattern(pattern)
    const l2 = await getL2()
    if (l2) await l2.delPattern(pattern)
  } else {
    l1Clear()
    const l2 = await getL2()
    if (l2) await l2.delPattern(allFlagsPattern())
  }
}

export function resetFeatureFlagCache(): void {
  l1Clear()
  cachedL2 = null
  pendingL2 = null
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
