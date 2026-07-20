/**
 * Policy Engine — types.
 *
 * The Policy Engine is the SINGLE source of truth for every configurable
 * business rule in Coterie: payment splits, meeting thresholds, lottery
 * limits, recommendation weights, notification quotas, moderation
 * triggers, etc. It replaces the hardcoded `AppConfig` fields (which
 * remain for backward-compat during the migration) with a per-key,
 * versioned, overrideable, audited, cacheable lookup.
 *
 * Server-only.
 */

/**
 * All policy categories. Each maps to a domain area of the platform and
 * is used for grouping in the admin UI + filtering in queries.
 */
export type PolicyCategory =
  | 'partner'
  | 'subscription'
  | 'payment'
  | 'meeting'
  | 'lottery'
  | 'verification'
  | 'rating'
  | 'recommendation'
  | 'swap'
  | 'wallet'
  | 'notification'
  | 'moderation'

/**
 * The JSON type a policy value parses to. The `type` field on `Policy`
 * is one of these strings; the engine uses it to deserialise the stored
 * JSON value into the correct runtime type.
 */
export type PolicyType =
  | 'number'
  | 'boolean'
  | 'string'
  | 'json'
  | 'percentage'

/**
 * Override scope. Determines how specific an override is — `user` is
 * most specific (wins over all others), `global` is least specific
 * (acts as the baseline).
 */
export type PolicyScope = 'global' | 'country' | 'role' | 'user'

/**
 * A parsed policy value. Carries the resolved value plus metadata
 * about where it came from (default value, base value, or override).
 */
export interface PolicyValue<T> {
  /** The resolved value (override > base > default). */
  value: T
  /** The policy key, e.g. `payment.platformFeePct`. */
  key: string
  /** The policy type — controls how `value` was parsed. */
  type: PolicyType
  /** The current version of the policy (monotonically increasing). */
  version: number
  /** Where the resolved value came from. */
  source: 'default' | 'base' | 'override'
  /** If `source === 'override'`, the scope that matched. */
  matchedScope?: PolicyScope
  /** If `source === 'override'`, the scopeValue that matched. */
  matchedScopeValue?: string | null
}

/**
 * Context for resolving policy overrides. The engine walks this in
 * order of specificity: `userId` (most specific) → `role` → `country`
 * → `global` (baseline).
 *
 * All fields optional: a request with no context resolves the baseline
 * (or `global` override if any).
 */
export interface PolicyContext {
  /** The user's id — used to look up `user`-scoped overrides. */
  userId?: string
  /** The user's role — used to look up `role`-scoped overrides. */
  role?: string
  /** The user's ISO-2 country code (e.g. `GH`) — used for `country`-scoped overrides. */
  country?: string
  /** The user's user-agent string (for diagnostic / audit purposes). */
  userAgent?: string
}

/**
 * A policy definition — the in-memory representation used by the
 * `DEFAULT_POLICIES` catalog + the engine's seed routine.
 */
export interface PolicyDefinition {
  key: string
  name: string
  description?: string
  category: PolicyCategory
  type: PolicyType
  /** JSON-encoded default value (used when no value AND no override). */
  defaultValue: string
}

/**
 * The shape of a `Policy` row from Prisma, with overrides + audit logs
 * optionally included. Used by the admin API.
 */
export interface PolicyRow {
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
  auditLogs: Array<{
    id: string
    action: string
    version: number
    before: string | null
    after: string | null
    actorId: string | null
    reason: string | null
    createdAt: Date
  }>
}

/**
 * Audit-log actions for the policy engine.
 */
export type PolicyAuditAction =
  | 'created'
  | 'updated'
  | 'overridden'
  | 'deleted'
  | 'rollback'
