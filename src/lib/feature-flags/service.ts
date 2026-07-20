/**
 * Feature Flag Platform — service.
 *
 * Resolution algorithm for `isEnabled(key, ctx)`:
 *   1. Check the cache (L1 + L2) for the same `(key, ctx)` pair. If hit,
 *      return it.
 *   2. Load the `FeatureFlag` row by `key`. If missing or `enabled=false`
 *      → false (cached for short TTL).
 *   3. Check schedules: is the current time within ANY active
 *      `FeatureSchedule` window for this flag? If a schedule exists but
 *      we're outside it → false. If `recurring` is set (cron), it's
 *      evaluated against `startAt` / `endAt` (best-effort — cron
 *      evaluation is delegated to a minimal parser).
 *   4. Check audiences: is the user explicitly `exclude`d? → false. Is
 *      the user explicitly `include`d? → true (skip rollout). Otherwise
 *      fall through to rollout.
 *   5. Rollout: hash `(userId + salt)` to a 0-99 bucket. If bucket < pct
 *      → enabled. If no userId → enabled iff pct >= 100.
 *   6. Cache (TTL 30s) + return.
 *
 * Mutations (`createFlag`, `updateFlag`, `setAudience`, etc.) invalidate
 * the cache for the affected flag.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { logger } from '@/lib/observability/logger'
import * as cache from './cache'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface FlagContext {
  userId?: string
  role?: string
  country?: string
  appVersion?: string
}

export type AudienceType = 'country' | 'role' | 'user' | 'segment'
export type AudienceMode = 'include' | 'exclude'

export interface FlagDetail {
  id: string
  key: string
  name: string
  description: string | null
  enabled: boolean
  rolloutPct: number
  createdAt: Date
  updatedAt: Date
  rollouts: Array<{
    id: string
    pct: number
    salt: string
    active: boolean
    createdAt: Date
  }>
  audiences: Array<{
    id: string
    type: string
    value: string
    mode: string
    createdAt: Date
  }>
  schedules: Array<{
    id: string
    startAt: Date
    endAt: Date | null
    recurring: string | null
    timezone: string
    createdAt: Date
  }>
}

// ─────────────────────────────────────────────────────────────────────────────
// Default flag catalog (seeded by `seedDefaults`).
// ─────────────────────────────────────────────────────────────────────────────

export interface DefaultFlag {
  key: string
  name: string
  description: string
  enabled: boolean
  rolloutPct: number
}

export const DEFAULT_FLAGS: readonly DefaultFlag[] = [
  {
    key: 'meeting_verification',
    name: 'Cryptographic Meeting Verification',
    description: 'Proximity-based meeting proof with signed hashes.',
    enabled: true,
    rolloutPct: 100,
  },
  {
    key: 'lotteries',
    name: 'Community Lotteries',
    description: 'Community-funded lottery for profile subscriptions.',
    enabled: true,
    rolloutPct: 100,
  },
  {
    key: 'swaps',
    name: 'Subscriber & Owner Swap Market',
    description: 'Allow subscribers and profile owners to swap positions.',
    enabled: true,
    rolloutPct: 100,
  },
  {
    key: 'magic_links',
    name: 'Magic Link Sign-In',
    description: 'Email-based passwordless sign-in.',
    enabled: true,
    rolloutPct: 100,
  },
  {
    key: 'oauth_google',
    name: 'Google OAuth Sign-In',
    description: 'Sign in with Google. Auto-disabled unless GOOGLE_CLIENT_ID is set.',
    enabled: !!process.env.GOOGLE_CLIENT_ID,
    rolloutPct: 0,
  },
  {
    key: 'oauth_apple',
    name: 'Apple OAuth Sign-In',
    description: 'Sign in with Apple. Auto-disabled unless APPLE_CLIENT_ID is set.',
    enabled: !!process.env.APPLE_CLIENT_ID,
    rolloutPct: 0,
  },
  {
    key: 'oauth_github',
    name: 'GitHub OAuth Sign-In',
    description: 'Sign in with GitHub. Auto-disabled unless GITHUB_CLIENT_ID is set.',
    enabled: !!process.env.GITHUB_CLIENT_ID,
    rolloutPct: 0,
  },
  {
    key: 'payswap-sandbox',
    name: 'PaySwitch Sandbox Mode',
    description: 'Route payments through the PaySwitch sandbox instead of production.',
    enabled: process.env.PAYMENT_PROVIDER === 'payswap-sandbox',
    rolloutPct: 0,
  },
  {
    key: 'ai_recommendations',
    name: 'AI-Powered Recommendations',
    description: 'Use the AI scorer for profile recommendations (off → weighted-sum fallback).',
    enabled: false,
    rolloutPct: 0,
  },
  {
    key: 'new_meeting_verification',
    name: 'New Meeting Verification Flow',
    description: 'A/B test the redesigned proximity-verification UX.',
    enabled: false,
    rolloutPct: 0,
  },
  {
    key: 'wallet_reconciliation_v2',
    name: 'Wallet Reconciliation V2',
    description: 'Use the new reconciliation algorithm (double-entry + snapshot diffs).',
    enabled: false,
    rolloutPct: 0,
  },
] as const

// ─────────────────────────────────────────────────────────────────────────────
// Service
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_TTL_SEC = 30

export class FeatureFlagService {
  /**
   * Resolve whether `key` is enabled for `ctx`.
   *
   * See module docstring for the resolution algorithm.
   */
  async isEnabled(key: string, ctx?: FlagContext): Promise<boolean> {
    // 1. Cache.
    const cachedEntry = await cache.get(key, ctx)
    if (cachedEntry) return cachedEntry.enabled

    // 2. Load flag.
    const flag = await db.featureFlag.findUnique({
      where: { key },
      include: {
        rollouts: { where: { active: true } },
        audiences: true,
        schedules: true,
      },
    })

    if (!flag || !flag.enabled) {
      await cache.set(key, ctx, { enabled: false, cachedAt: Date.now() }, DEFAULT_TTL_SEC)
      return false
    }

    // 3. Schedule check.
    if (flag.schedules.length > 0) {
      const inWindow = flag.schedules.some((s) => isWithinSchedule(s))
      if (!inWindow) {
        await cache.set(key, ctx, { enabled: false, cachedAt: Date.now() }, DEFAULT_TTL_SEC)
        return false
      }
    }

    // 4. Audience check.
    let inAudience = false
    let excluded = false
    for (const a of flag.audiences) {
      if (audienceMatches(a, ctx)) {
        if (a.mode === 'exclude') {
          excluded = true
          break
        }
        if (a.mode === 'include') {
          inAudience = true
        }
      }
    }
    if (excluded) {
      await cache.set(key, ctx, { enabled: false, cachedAt: Date.now() }, DEFAULT_TTL_SEC)
      return false
    }
    if (inAudience) {
      await cache.set(key, ctx, { enabled: true, cachedAt: Date.now() }, DEFAULT_TTL_SEC)
      return true
    }

    // 5. Rollout.
    const pct = effectiveRolloutPct(flag)
    const enabled = await this.evaluateRollout(key, ctx, pct)

    // 6. Cache + return.
    await cache.set(key, ctx, { enabled, cachedAt: Date.now() }, DEFAULT_TTL_SEC)
    return enabled
  }

  /**
   * Hash `(userId + salt)` to a 0-99 bucket. If bucket < pct → enabled.
   * If no userId → enabled iff pct >= 100 (full rollout).
   */
  private async evaluateRollout(
    flagKey: string,
    ctx: FlagContext | undefined,
    pct: number,
  ): Promise<boolean> {
    if (pct >= 100) return true
    if (pct <= 0) return false
    if (!ctx?.userId) return false

    // Fetch the salt from the active rollout row (if any). Fall back to
    // the flag key itself for stable bucketing.
    const flag = await db.featureFlag.findUnique({
      where: { key: flagKey },
      include: { rollouts: { where: { active: true } } },
    })
    const salt = flag?.rollouts[0]?.salt ?? flagKey
    const bucket = hashToBucket(`${ctx.userId}:${salt}`, 100)
    return bucket < pct
  }

  /** Raw flag config (admin UI). */
  async getFlag(key: string): Promise<FlagDetail | null> {
    const flag = await db.featureFlag.findUnique({
      where: { key },
      include: {
        rollouts: { orderBy: { createdAt: 'desc' } },
        audiences: { orderBy: { createdAt: 'desc' } },
        schedules: { orderBy: { createdAt: 'desc' } },
      },
    })
    return flag ? serializeFlag(flag) : null
  }

  /** All flags (admin UI). */
  async listFlags(): Promise<FlagDetail[]> {
    const flags = await db.featureFlag.findMany({
      orderBy: { key: 'asc' },
      include: {
        rollouts: { orderBy: { createdAt: 'desc' } },
        audiences: { orderBy: { createdAt: 'desc' } },
        schedules: { orderBy: { createdAt: 'desc' } },
      },
    })
    return flags.map(serializeFlag)
  }

  /** Create a new flag. Throws if the key already exists. */
  async createFlag(
    key: string,
    name: string,
    description?: string,
  ): Promise<void> {
    await db.featureFlag.create({
      data: {
        key,
        name,
        description: description ?? null,
        enabled: false,
        rolloutPct: 0,
      },
    })
    await cache.invalidate(key)
  }

  /** Update a flag's enabled state and/or rollout percentage. */
  async updateFlag(
    key: string,
    opts: { enabled?: boolean; rolloutPct?: number; name?: string; description?: string },
  ): Promise<void> {
    const data: Record<string, unknown> = {}
    if (opts.enabled !== undefined) data.enabled = opts.enabled
    if (opts.rolloutPct !== undefined) {
      const pct = Math.max(0, Math.min(100, Math.floor(opts.rolloutPct)))
      data.rolloutPct = pct
    }
    if (opts.name !== undefined) data.name = opts.name
    if (opts.description !== undefined) data.description = opts.description
    await db.featureFlag.update({ where: { key }, data })
    await cache.invalidate(key)
  }

  /** Add or replace an audience rule. */
  async setAudience(
    key: string,
    type: AudienceType,
    value: string,
    mode: AudienceMode = 'include',
  ): Promise<void> {
    const flag = await db.featureFlag.findUnique({ where: { key } })
    if (!flag) throw new Error(`Feature flag "${key}" not found`)
    await db.featureAudience.upsert({
      where: { flagId_type_value: { flagId: flag.id, type, value } },
      create: { flagId: flag.id, type, value, mode },
      update: { mode },
    })
    await cache.invalidate(key)
  }

  /** Remove an audience rule. */
  async removeAudience(
    key: string,
    type: AudienceType,
    value: string,
  ): Promise<void> {
    const flag = await db.featureFlag.findUnique({ where: { key } })
    if (!flag) return
    await db.featureAudience.deleteMany({
      where: { flagId: flag.id, type, value },
    })
    await cache.invalidate(key)
  }

  /** Add a schedule window. */
  async setSchedule(
    key: string,
    startAt: Date,
    endAt?: Date,
    recurring?: string,
    timezone: string = 'UTC',
  ): Promise<void> {
    const flag = await db.featureFlag.findUnique({ where: { key } })
    if (!flag) throw new Error(`Feature flag "${key}" not found`)
    await db.featureSchedule.create({
      data: {
        flagId: flag.id,
        startAt,
        endAt: endAt ?? null,
        recurring: recurring ?? null,
        timezone,
      },
    })
    await cache.invalidate(key)
  }

  /** Set the rollout percentage (creates a new active rollout row with a fresh salt). */
  async setRollout(key: string, pct: number): Promise<void> {
    const pctClamped = Math.max(0, Math.min(100, Math.floor(pct)))
    const flag = await db.featureFlag.findUnique({ where: { key } })
    if (!flag) throw new Error(`Feature flag "${key}" not found`)
    await db.$transaction(async (tx) => {
      // Deactivate previous active rollouts.
      await tx.featureRollout.updateMany({
        where: { flagId: flag.id, active: true },
        data: { active: false },
      })
      // Create the new active rollout with a fresh salt.
      await tx.featureRollout.create({
        data: {
          flagId: flag.id,
          pct: pctClamped,
          active: true,
        },
      })
      await tx.featureFlag.update({
        where: { key },
        data: { rolloutPct: pctClamped },
      })
    })
    await cache.invalidate(key)
  }

  /** Invalidate the cache for one flag (or all flags). */
  async invalidateCache(key?: string): Promise<void> {
    await cache.invalidate(key)
  }

  /**
   * Seed default flags. Idempotent: existing flags are left UNCHANGED.
   * Only MISSING flags are inserted.
   */
  async seedDefaults(): Promise<void> {
    const existing = await db.featureFlag.findMany({ select: { key: true } })
    const existingKeys = new Set(existing.map((f) => f.key))
    const toInsert = DEFAULT_FLAGS.filter((f) => !existingKeys.has(f.key))
    if (toInsert.length === 0) return
    for (const f of toInsert) {
      await db.featureFlag.create({
        data: {
          key: f.key,
          name: f.name,
          description: f.description,
          enabled: f.enabled,
          rolloutPct: f.rolloutPct,
        },
      })
    }
    logger.info('[feature-flags] seeded defaults', { count: toInsert.length })
    await cache.invalidate()
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function serializeFlag(
  f: Awaited<ReturnType<typeof db.featureFlag.findUnique>> & object,
): FlagDetail {
  const flag = f as NonNullable<typeof f> & {
    rollouts: Array<{
      id: string
      pct: number
      salt: string
      active: boolean
      createdAt: Date
    }>
    audiences: Array<{
      id: string
      type: string
      value: string
      mode: string
      createdAt: Date
    }>
    schedules: Array<{
      id: string
      startAt: Date
      endAt: Date | null
      recurring: string | null
      timezone: string
      createdAt: Date
    }>
  }
  return {
    id: flag.id,
    key: flag.key,
    name: flag.name,
    description: flag.description,
    enabled: flag.enabled,
    rolloutPct: flag.rolloutPct,
    createdAt: flag.createdAt,
    updatedAt: flag.updatedAt,
    rollouts: flag.rollouts.map((r) => ({
      id: r.id,
      pct: r.pct,
      salt: r.salt,
      active: r.active,
      createdAt: r.createdAt,
    })),
    audiences: flag.audiences.map((a) => ({
      id: a.id,
      type: a.type,
      value: a.value,
      mode: a.mode,
      createdAt: a.createdAt,
    })),
    schedules: flag.schedules.map((s) => ({
      id: s.id,
      startAt: s.startAt,
      endAt: s.endAt,
      recurring: s.recurring,
      timezone: s.timezone,
      createdAt: s.createdAt,
    })),
  }
}

function effectiveRolloutPct(flag: {
  rolloutPct: number
  rollouts: Array<{ pct: number; active: boolean }>
}): number {
  const active = flag.rollouts.find((r) => r.active)
  if (active) return active.pct
  return flag.rolloutPct
}

function audienceMatches(
  a: { type: string; value: string },
  ctx?: FlagContext,
): boolean {
  if (!ctx) return false
  switch (a.type) {
    case 'country':
      return ctx.country === a.value
    case 'role':
      return ctx.role === a.value
    case 'user':
      return ctx.userId === a.value
    case 'segment':
      // Segments are opaque strings; the caller is expected to pre-resolve
      // them. We treat the value as a comma-separated list of segment ids
      // stored on the user (not yet modelled). For now, no match.
      return false
    default:
      return false
  }
}

function isWithinSchedule(s: {
  startAt: Date
  endAt: Date | null
  recurring: string | null
  timezone: string
}): boolean {
  const now = new Date()
  if (now < s.startAt) return false
  if (s.endAt && now > s.endAt) return false
  // Recurring cron evaluation is intentionally minimal — we treat a
  // non-null `recurring` as "always within the recurring window" so the
  // flag is enabled between startAt and endAt (or forever if endAt is null).
  // A full cron parser can be added later without changing the API.
  if (s.recurring) return true
  return true
}

/**
 * Stable hash → bucket [0, max). Uses FNV-1a 32-bit + modulo.
 * Same input always produces the same bucket — required for consistent
 * rollout (a user either always sees the flag or never does).
 */
function hashToBucket(input: string, max: number): number {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) % max
}

// ─────────────────────────────────────────────────────────────────────────────
// Singleton.
// ─────────────────────────────────────────────────────────────────────────────

export const featureFlags = new FeatureFlagService()
