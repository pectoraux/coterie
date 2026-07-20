/**
 * Policy Engine — the centralized, versioned, audited, cacheable business
 * rule registry.
 *
 * Resolution algorithm for `get(key, ctx)`:
 *   1. Check the cache (L1 in-process + L2 Redis) for a prior resolution
 *      of the SAME `(key, ctx)` pair. If hit, return it.
 *   2. Load the `Policy` row by `key`. If not found, fall back to the
 *      `DEFAULT_POLICIES` catalog (seed + retry once). If still not found,
 *      throw a `PolicyNotFoundError`.
 *   3. Resolve overrides: walk the override list in specificity order
 *      `user > role > country > global` and pick the FIRST match. The
 *      `global` override (scope='global', scopeValue=null) acts as a
 *      baseline override that wins over the policy's `defaultValue`
 *      but loses to any more specific override.
 *   4. If an override matched, use its value. Otherwise, use `policy.value`
 *      if non-null, else `policy.defaultValue`.
 *   5. Parse the JSON-encoded value according to `policy.type`:
 *        - `number`     → JSON.parse → Number
 *        - `boolean`    → JSON.parse → Boolean
 *        - `string`     → JSON.parse → String (already a JSON-quoted string)
 *        - `json`       → JSON.parse → any
 *        - `percentage` → JSON.parse → Number (0-100)
 *   6. Cache the result (TTL 60s by default).
 *   7. Return the value.
 *
 * Mutations (`set`, `setOverride`, `removeOverride`, `rollback`):
 *   - All run inside a `db.$transaction` so the policy update + audit
 *     log row are atomic.
 *   - Each mutation writes a `PolicyAuditLog` row capturing the before/
 *     after state, the actorId, and a human-readable reason.
 *   - Each mutation increments `policy.version` (monotonic).
 *   - Each mutation invalidates the cache for that policy (all contexts).
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { logger } from '@/lib/observability/logger'
import type { PrismaTransaction } from '@/lib/events/bus'
import {
  DEFAULT_POLICIES,
  getDefaultPolicyMap,
} from './defaults'
import {
  type PolicyCategory,
  type PolicyContext,
  type PolicyDefinition,
  type PolicyScope,
  type PolicyType,
  type PolicyAuditAction,
} from './types'
import * as cache from './cache'

// ─────────────────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────────────────

export class PolicyNotFoundError extends Error {
  constructor(public key: string) {
    super(`Policy not found: "${key}"`)
    this.name = 'PolicyNotFoundError'
  }
}

export class PolicyTypeError extends Error {
  constructor(public key: string, public type: string, message: string) {
    super(`Policy "${key}" (${type}): ${message}`)
    this.name = 'PolicyTypeError'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Engine
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_TTL_SEC = 60

const SCOPE_SPECIFICITY: Record<PolicyScope, number> = {
  user: 4,
  role: 3,
  country: 2,
  global: 1,
}

export class PolicyEngine {
  /**
   * Resolve a policy value for the given context.
   *
   * Order:
   *   1. Cache (L1 + L2).
   *   2. DB lookup.
   *   3. Override resolution (user > role > country > global).
   *   4. Fallback to `value` or `defaultValue`.
   *   5. JSON parse according to `type`.
   *   6. Cache + return.
   */
  async get<T>(
    key: string,
    ctx?: PolicyContext,
    defaultValue?: T,
  ): Promise<T> {
    // 1. Cache.
    const cachedEntry = await cache.get<T>(key, ctx)
    if (cachedEntry) return cachedEntry.value

    // 2. DB lookup.
    let policy = await db.policy.findUnique({
      where: { key },
      include: { overrides: true },
    })

    // 3. If missing, seed defaults once and retry.
    if (!policy) {
      try {
        await this.seedDefaults()
        policy = await db.policy.findUnique({
          where: { key },
          include: { overrides: true },
        })
      } catch (err) {
        logger.warn('[policy] seedDefaults during get() failed', {
          key,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    if (!policy) {
      // Final fallback: try the in-memory DEFAULT_POLICIES catalog.
      const def = getDefaultPolicyMap().get(key)
      if (def) {
        const fallbackValue = parseValue(def.type, def.defaultValue, key)
        // Cache it briefly so we don't re-do this lookup on every call.
        await cache.set(
          key,
          ctx,
          {
            value: fallbackValue,
            source: 'default',
            version: 0,
            cachedAt: Date.now(),
          },
          DEFAULT_TTL_SEC,
        )
        return fallbackValue as T
      }
      if (defaultValue !== undefined) return defaultValue
      throw new PolicyNotFoundError(key)
    }

    // 4. Override resolution.
    const override = resolveOverride(policy.overrides, ctx)
    let rawValue: string
    let source: 'default' | 'base' | 'override'
    if (override) {
      rawValue = override.value
      source = 'override'
    } else if (policy.value) {
      rawValue = policy.value
      source = 'base'
    } else {
      rawValue = policy.defaultValue
      source = 'default'
    }

    // 5. Parse.
    const parsed = parseValue(
      policy.type as PolicyType,
      rawValue,
      key,
    ) as T

    // 6. Cache.
    await cache.set(
      key,
      ctx,
      {
        value: parsed,
        source,
        version: policy.version,
        cachedAt: Date.now(),
        ...(override
          ? {
              matchedScope: override.scope as PolicyScope,
              matchedScopeValue: override.scopeValue,
            }
          : {}),
      },
      DEFAULT_TTL_SEC,
    )

    return parsed
  }

  /**
   * Batch-resolve multiple policy keys for the same context. Returns a
   * `Record<key, value>` map. Missing keys are SKIPPED (callers that
   * need to know about misses should call `get()` individually).
   *
   * Implemented as parallel `get()` calls — the cache makes this cheap
   * after the first hit.
   */
  async getMany(
    keys: string[],
    ctx?: PolicyContext,
  ): Promise<Record<string, unknown>> {
    const entries = await Promise.all(
      keys.map(async (k) => {
        try {
          return [k, await this.get(k, ctx)] as const
        } catch {
          return null
        }
      }),
    )
    const out: Record<string, unknown> = {}
    for (const entry of entries) {
      if (entry) out[entry[0]] = entry[1]
    }
    return out
  }

  /**
   * Update a policy's `value`. Increments version, writes audit log,
   * invalidates cache. Does NOT touch overrides.
   */
  async set(
    key: string,
    value: unknown,
    reason?: string,
    actorId?: string,
  ): Promise<void> {
    await db.$transaction(async (tx) => {
      const before = await tx.policy.findUnique({ where: { key } })
      if (!before) throw new PolicyNotFoundError(key)

      const encoded = encodeValue(value)
      const nextVersion = before.version + 1
      const after = await tx.policy.update({
        where: { key },
        data: {
          value: encoded,
          version: nextVersion,
        },
      })
      await writeAuditLog(tx, {
        policyId: before.id,
        action: 'updated',
        version: nextVersion,
        before: { value: before.value, version: before.version },
        after: { value: after.value, version: after.version },
        actorId,
        reason,
      })
    })
    await cache.invalidate(key)
  }

  /**
   * Add or replace an override for a policy. Writes an audit log entry
   * with action=`overridden`. Invalidates the cache for the policy.
   */
  async setOverride(
    key: string,
    scope: PolicyScope,
    scopeValue: string | null,
    value: unknown,
    reason?: string,
    actorId?: string,
  ): Promise<void> {
    await db.$transaction(async (tx) => {
      const policy = await tx.policy.findUnique({ where: { key } })
      if (!policy) throw new PolicyNotFoundError(key)

      const encoded = encodeValue(value)
      const existing = await tx.policyOverride.findUnique({
        where: {
          policyId_scope_scopeValue: {
            policyId: policy.id,
            scope,
            scopeValue: scopeValue ?? '',
          },
        },
      })

      const before = existing
        ? { scope: existing.scope, scopeValue: existing.scopeValue, value: existing.value }
        : null

      await tx.policyOverride.upsert({
        where: {
          policyId_scope_scopeValue: {
            policyId: policy.id,
            scope,
            scopeValue: scopeValue ?? '',
          },
        },
        create: {
          policyId: policy.id,
          scope,
          scopeValue: scopeValue ?? '',
          value: encoded,
          reason: reason ?? null,
          createdBy: actorId ?? null,
        },
        update: {
          value: encoded,
          reason: reason ?? null,
          createdBy: actorId ?? null,
        },
      })

      const nextVersion = policy.version + 1
      await tx.policy.update({
        where: { key },
        data: { version: nextVersion },
      })

      await writeAuditLog(tx, {
        policyId: policy.id,
        action: 'overridden',
        version: nextVersion,
        before,
        after: { scope, scopeValue, value: encoded },
        actorId,
        reason,
      })
    })
    await cache.invalidate(key)
  }

  /**
   * Remove an override. Writes an audit log entry. Invalidates cache.
   */
  async removeOverride(
    key: string,
    scope: PolicyScope,
    scopeValue: string | null,
  ): Promise<void> {
    await db.$transaction(async (tx) => {
      const policy = await tx.policy.findUnique({ where: { key } })
      if (!policy) throw new PolicyNotFoundError(key)

      const existing = await tx.policyOverride.findUnique({
        where: {
          policyId_scope_scopeValue: {
            policyId: policy.id,
            scope,
            scopeValue: scopeValue ?? '',
          },
        },
      })
      if (!existing) return

      await tx.policyOverride.delete({ where: { id: existing.id } })

      const nextVersion = policy.version + 1
      await tx.policy.update({
        where: { key },
        data: { version: nextVersion },
      })

      await writeAuditLog(tx, {
        policyId: policy.id,
        action: 'overridden',
        version: nextVersion,
        before: { scope, scopeValue, value: existing.value, removed: true },
        after: null,
        reason: 'override removed',
      })
    })
    await cache.invalidate(key)
  }

  /**
   * Return the audit history for a policy (newest first).
   */
  async getHistory(key: string, limit = 50): Promise<Array<{
    id: string
    action: string
    version: number
    before: string | null
    after: string | null
    actorId: string | null
    reason: string | null
    createdAt: Date
  }>> {
    const policy = await db.policy.findUnique({ where: { key } })
    if (!policy) throw new PolicyNotFoundError(key)
    return db.policyAuditLog.findMany({
      where: { policyId: policy.id },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })
  }

  /**
   * Rollback a policy to a previous version. Restores the `value` field
   * from the audit log entry for `toVersion` (the `after` snapshot of
   * the audit entry whose `version` === `toVersion`). Increments the
   * version (so the rollback itself is audited).
   *
   * Does NOT touch overrides — to roll back an override, use
   * `removeOverride` or `setOverride` with the previous value.
   */
  async rollback(
    key: string,
    toVersion: number,
    actorId?: string,
  ): Promise<void> {
    await db.$transaction(async (tx) => {
      const policy = await tx.policy.findUnique({ where: { key } })
      if (!policy) throw new PolicyNotFoundError(key)

      // Find the audit log entry for `toVersion`. The `after` snapshot
      // captures the value as it was after that version was applied.
      const auditEntry = await tx.policyAuditLog.findFirst({
        where: { policyId: policy.id, version: toVersion },
        orderBy: { createdAt: 'desc' },
      })
      if (!auditEntry) {
        throw new Error(
          `Policy "${key}": no audit log entry for version ${toVersion}`,
        )
      }

      const before = {
        value: policy.value,
        version: policy.version,
      }

      // Parse the `after` snapshot to recover the value at `toVersion`.
      let restoredValue: string | null = policy.value
      try {
        const afterSnap = auditEntry.after
          ? (JSON.parse(auditEntry.after) as { value?: unknown })
          : null
        if (afterSnap && typeof afterSnap.value !== 'undefined') {
          // Re-encode to ensure consistent JSON format.
          restoredValue = encodeValue(afterSnap.value)
        } else if (auditEntry.after === null) {
          // The version had no value (used defaultValue).
          restoredValue = null
        }
      } catch {
        // If we can't parse the snapshot, fall back to the raw value.
      }

      const nextVersion = policy.version + 1
      const after = await tx.policy.update({
        where: { key },
        data: {
          value: restoredValue,
          version: nextVersion,
        },
      })

      await writeAuditLog(tx, {
        policyId: policy.id,
        action: 'rollback',
        version: nextVersion,
        before,
        after: { value: after.value, version: after.version, rolledBackTo: toVersion },
        actorId,
        reason: `rolled back to version ${toVersion}`,
      })
    })
    await cache.invalidate(key)
  }

  /**
   * Invalidate the cache for one policy (or all policies if `key` is
   * omitted). Callers should invoke this after any out-of-band mutation
   * (e.g. direct DB writes by an admin script).
   */
  async invalidateCache(key?: string): Promise<void> {
    await cache.invalidate(key)
  }

  /**
   * Seed all default policies into the DB. Idempotent: existing policies
   * are left UNCHANGED (their `value`, `version`, and overrides are
   * preserved). Only MISSING policies are inserted.
   *
   * Safe to call multiple times — runs inside a transaction.
   */
  async seedDefaults(): Promise<void> {
    await db.$transaction(async (tx) => {
      const existing = await tx.policy.findMany({
        select: { key: true },
      })
      const existingKeys = new Set(existing.map((p) => p.key))
      const toInsert = DEFAULT_POLICIES.filter(
        (d) => !existingKeys.has(d.key),
      )
      if (toInsert.length === 0) return

      for (const def of toInsert) {
        const created = await tx.policy.create({
          data: {
            key: def.key,
            name: def.name,
            description: def.description ?? null,
            category: def.category,
            type: def.type,
            defaultValue: def.defaultValue,
            value: def.defaultValue, // start with the default value
            version: 1,
            active: true,
          },
        })
        await tx.policyAuditLog.create({
          data: {
            policyId: created.id,
            action: 'created',
            version: 1,
            before: null,
            after: JSON.stringify({
              key: def.key,
              value: null,
              defaultValue: def.defaultValue,
            }),
            actorId: null,
            reason: 'seedDefaults',
          },
        })
      }
      logger.info('[policy] seeded defaults', { count: toInsert.length })
    })
    // New policies → invalidate the "key not found" negative cache (if any).
    await cache.invalidate()
  }

  /**
   * Convenience: list all policies (admin UI). Returns rows with their
   * current resolved value + overrides + audit history (last 10 entries).
   */
  async listAll(): Promise<Array<{
    id: string
    key: string
    name: string
    description: string | null
    category: string
    type: string
    value: string | null
    defaultValue: string
    version: number
    active: boolean
    createdAt: Date
    updatedAt: Date
    overrides: Array<{
      id: string
      scope: string
      scopeValue: string | null
      value: string
      reason: string | null
      createdBy: string | null
      createdAt: Date
    }>
  }>> {
    return db.policy.findMany({
      orderBy: [{ category: 'asc' }, { key: 'asc' }],
      include: {
        overrides: {
          orderBy: { createdAt: 'desc' },
        },
      },
    })
  }

  /**
   * Convenience: get a single policy with its audit history (admin UI).
   */
  async getDetail(key: string) {
    const policy = await db.policy.findUnique({
      where: { key },
      include: {
        overrides: { orderBy: { createdAt: 'desc' } },
        auditLogs: {
          orderBy: { createdAt: 'desc' },
          take: 50,
        },
      },
    })
    if (!policy) throw new PolicyNotFoundError(key)
    return policy
  }

  /**
   * Convenience: create a new policy (admin UI). Throws if the key
   * already exists.
   */
  async create(
    def: PolicyDefinition & { value?: string },
    actorId?: string,
  ): Promise<void> {
    await db.$transaction(async (tx) => {
      const existing = await tx.policy.findUnique({ where: { key: def.key } })
      if (existing) {
        throw new Error(`Policy "${def.key}" already exists`)
      }
      const created = await tx.policy.create({
        data: {
          key: def.key,
          name: def.name,
          description: def.description ?? null,
          category: def.category,
          type: def.type,
          defaultValue: def.defaultValue,
          value: def.value ?? null,
          version: 1,
          active: true,
        },
      })
      await writeAuditLog(tx, {
        policyId: created.id,
        action: 'created',
        version: 1,
        before: null,
        after: JSON.stringify({
          key: def.key,
          value: def.value ?? null,
          defaultValue: def.defaultValue,
        }),
        actorId,
        reason: 'manual create',
      })
    })
    await cache.invalidate(def.key)
  }

  /**
   * Convenience: deactivate a policy (admin UI). Soft-delete — the row
   * is kept for audit history. Writes an audit log entry with action=`deleted`.
   */
  async deactivate(key: string, actorId?: string): Promise<void> {
    await db.$transaction(async (tx) => {
      const before = await tx.policy.findUnique({ where: { key } })
      if (!before) throw new PolicyNotFoundError(key)
      const nextVersion = before.version + 1
      await tx.policy.update({
        where: { key },
        data: { active: false, version: nextVersion },
      })
      await writeAuditLog(tx, {
        policyId: before.id,
        action: 'deleted',
        version: nextVersion,
        before: { active: before.active },
        after: { active: false },
        actorId,
        reason: 'deactivated',
      })
    })
    await cache.invalidate(key)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers — override resolution, value parsing, audit log.
// ─────────────────────────────────────────────────────────────────────────────

function resolveOverride<T extends { scope: string; scopeValue: string | null }>(
  overrides: T[],
  ctx?: PolicyContext,
): T | null {
  if (overrides.length === 0) return null

  // Build the candidate matchers in specificity order.
  const candidates: Array<{ scope: PolicyScope; scopeValue: string | null }> = []
  if (ctx?.userId) {
    candidates.push({ scope: 'user', scopeValue: ctx.userId })
  }
  if (ctx?.role) {
    candidates.push({ scope: 'role', scopeValue: ctx.role })
  }
  if (ctx?.country) {
    candidates.push({ scope: 'country', scopeValue: ctx.country })
  }
  // Global baseline — always a candidate.
  candidates.push({ scope: 'global', scopeValue: null })

  // Walk candidates in order; return the first matching override.
  for (const c of candidates) {
    const match = overrides.find(
      (o) => o.scope === c.scope && (o.scopeValue ?? null) === (c.scopeValue ?? null),
    )
    if (match) return match
  }
  return null
}

function parseValue(type: PolicyType, raw: string, key: string): unknown {
  try {
    const parsed = JSON.parse(raw)
    switch (type) {
      case 'number':
        if (typeof parsed !== 'number' || Number.isNaN(parsed)) {
          throw new Error(`expected number, got ${typeof parsed}`)
        }
        return parsed
      case 'percentage':
        if (typeof parsed !== 'number' || Number.isNaN(parsed)) {
          throw new Error(`expected percentage (number), got ${typeof parsed}`)
        }
        return parsed
      case 'boolean':
        if (typeof parsed !== 'boolean') {
          throw new Error(`expected boolean, got ${typeof parsed}`)
        }
        return parsed
      case 'string':
        if (typeof parsed !== 'string') {
          throw new Error(`expected string, got ${typeof parsed}`)
        }
        return parsed
      case 'json':
        // Any JSON value is acceptable.
        return parsed
      default:
        throw new Error(`unknown type "${type}"`)
    }
  } catch (err) {
    throw new PolicyTypeError(
      key,
      type,
      err instanceof Error ? err.message : String(err),
    )
  }
}

function encodeValue(value: unknown): string {
  if (typeof value === 'string') {
    // Strings must be JSON-encoded so they round-trip through `JSON.parse`.
    // If the caller already passed a JSON-encoded string, detect that and
    // pass through.
    try {
      JSON.parse(value)
      return value
    } catch {
      return JSON.stringify(value)
    }
  }
  return JSON.stringify(value)
}

async function writeAuditLog(
  tx: PrismaTransaction,
  params: {
    policyId: string
    action: PolicyAuditAction
    version: number
    before: unknown
    after: unknown
    actorId?: string
    reason?: string
  },
): Promise<void> {
  await tx.policyAuditLog.create({
    data: {
      policyId: params.policyId,
      action: params.action,
      version: params.version,
      before: serialize(params.before),
      after: serialize(params.after),
      actorId: params.actorId ?? null,
      reason: params.reason ?? null,
    },
  })
}

function serialize(v: unknown): string | null {
  if (v === undefined || v === null) return null
  if (typeof v === 'string') return v
  try {
    return JSON.stringify(v)
  } catch {
    return null
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Singleton.
// ─────────────────────────────────────────────────────────────────────────────

export const policyEngine = new PolicyEngine()

// Re-export types + helpers for callers.
export { cache as policyCache }
export { DEFAULT_POLICIES, getDefaultPolicyMap }
export type {
  PolicyCategory,
  PolicyContext,
  PolicyDefinition,
  PolicyScope,
  PolicyType,
  PolicyValue,
  PolicyRow,
  PolicyAuditAction,
} from './types'
