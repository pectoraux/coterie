/**
 * Audit logging service.
 *
 * Writes immutable `AuditLog` rows (and optional polymorphic
 * `AuditLogRelation` rows) for every significant business action. Three
 * entry points:
 *
 *  - `auditLog(params)` — fire-and-forget audit write. Accepts an optional
 *    `tx` to join the caller's transaction; otherwise opens its own.
 *    Failures are swallowed so audit logging never blocks business logic.
 *  - `withAudit(action, entityType, entityId, fn, opts?)` — wraps a unit of
 *    work; on success → outcome=`success`, on throw → outcome=`failure`
 *    (best-effort write) then re-throws. `fn` receives `{ setBefore,
 *    setAfter }` helpers.
 *  - `listAuditLogs(filter, pagination)` — admin read path (cursor-based).
 *
 * `before` / `after` are JSON-stringified (strings stored verbatim).
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import type { PrismaTransaction } from '@/lib/events/bus'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface AuditLogParams {
  /** Dot-notation action, e.g. `partnership.activate`, `config.edit`. */
  action: string
  /** Aggregate type, e.g. `Partnership`, `Application`, `Wallet`. */
  entityType: string
  /** Aggregate id. */
  entityId: string
  /** Snapshot of state before the action (JSON-serialized; strings stored verbatim). */
  before?: unknown
  /** Snapshot of state after the action (JSON-serialized; strings stored verbatim). */
  after?: unknown
  /** User who triggered the action. */
  actorId?: string | null
  ip?: string | null
  userAgent?: string | null
  requestId?: string | null
  correlationId?: string | null
  /** `success` | `failure` | `denied`. */
  outcome?: string
  /** Human-readable reason (especially for `failure` / `denied`). */
  reason?: string | null
  /** Optional polymorphic relations to attach (e.g. link to a Partnership). */
  relations?: Array<{
    entityType: string
    entityId: string
    userId?: string | null
    applicationId?: string | null
    partnershipId?: string | null
  }>
  /** Optional transaction client to join. */
  tx?: PrismaTransaction
}

export interface AuditListFilter {
  entityType?: string
  entityId?: string
  actorId?: string
  action?: string
  outcome?: string
}

export interface AuditListPagination {
  limit?: number
  cursor?: string
}

export interface AuditListResult {
  items: AuditLogRow[]
  nextCursor: string | null
  hasMore: boolean
}

export interface AuditLogRow {
  id: string
  actorId: string | null
  action: string
  entityType: string
  entityId: string
  before: string | null
  after: string | null
  ip: string | null
  userAgent: string | null
  requestId: string | null
  correlationId: string | null
  outcome: string
  reason: string | null
  createdAt: Date
  relations: Array<{
    id: string
    entityType: string
    entityId: string
    userId: string | null
    applicationId: string | null
    partnershipId: string | null
  }>
}

interface WithAuditOptions {
  actorId?: string | null
  ip?: string | null
  userAgent?: string | null
  requestId?: string | null
  correlationId?: string | null
  tx?: PrismaTransaction
  relations?: AuditLogParams['relations']
}

interface WithAuditHelpers {
  setBefore(value: unknown): void
  setAfter(value: unknown): void
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function serializeSnapshot(v: unknown): string | null {
  if (v === undefined || v === null) return null
  if (typeof v === 'string') return v
  try {
    return JSON.stringify(v)
  } catch {
    return null
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// auditLog
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Append an audit log entry (and optional polymorphic relations). Accepts
 * an optional `tx` to join the caller's transaction; otherwise opens its
 * own `db.$transaction`. Never throws — errors are swallowed so audit
 * logging never blocks business logic.
 */
export async function auditLog(p: AuditLogParams): Promise<void> {
  const write = async (client: PrismaTransaction) => {
    const row = await client.auditLog.create({
      data: {
        action: p.action,
        entityType: p.entityType,
        entityId: p.entityId,
        before: serializeSnapshot(p.before),
        after: serializeSnapshot(p.after),
        actorId: p.actorId ?? null,
        ip: p.ip ?? null,
        userAgent: p.userAgent ?? null,
        requestId: p.requestId ?? null,
        correlationId: p.correlationId ?? null,
        outcome: p.outcome ?? 'success',
        reason: p.reason ?? null,
        ...(p.relations && p.relations.length > 0
          ? {
              relations: {
                create: p.relations.map((r) => ({
                  entityType: r.entityType,
                  entityId: r.entityId,
                  userId: r.userId ?? null,
                  applicationId: r.applicationId ?? null,
                  partnershipId: r.partnershipId ?? null,
                })),
              },
            }
          : {}),
      },
    })
    return row
  }
  try {
    if (p.tx) {
      await write(p.tx)
    } else {
      await db.$transaction(write)
    }
  } catch {
    // Best-effort — never block business logic on audit logging.
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// withAudit
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Wrap a unit of work in an audit envelope. `fn` receives
 * `{ setBefore, setAfter }` helpers to capture state snapshots. On success →
 * writes an audit row with outcome=`success`. On throw → writes a
 * best-effort audit row with outcome=`failure` and the error message as
 * `reason`, then re-throws the original error.
 */
export async function withAudit<T>(
  action: string,
  entityType: string,
  entityId: string,
  fn: (helpers: WithAuditHelpers) => Promise<T>,
  opts: WithAuditOptions = {},
): Promise<T> {
  let before: unknown = undefined
  let after: unknown = undefined
  const helpers: WithAuditHelpers = {
    setBefore(v: unknown) {
      before = v
    },
    setAfter(v: unknown) {
      after = v
    },
  }
  try {
    const result = await fn(helpers)
    await auditLog({
      action,
      entityType,
      entityId,
      before,
      after,
      actorId: opts.actorId,
      ip: opts.ip,
      userAgent: opts.userAgent,
      requestId: opts.requestId,
      correlationId: opts.correlationId,
      outcome: 'success',
      relations: opts.relations,
      tx: opts.tx,
    })
    return result
  } catch (err) {
    const reason = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
    await auditLog({
      action,
      entityType,
      entityId,
      before,
      after,
      actorId: opts.actorId,
      ip: opts.ip,
      userAgent: opts.userAgent,
      requestId: opts.requestId,
      correlationId: opts.correlationId,
      outcome: 'failure',
      reason,
      relations: opts.relations,
      tx: opts.tx,
    })
    throw err
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// listAuditLogs
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Admin read path — cursor-based pagination (newest first). Includes
 * polymorphic `relations`.
 */
export async function listAuditLogs(
  filter: AuditListFilter = {},
  pagination: AuditListPagination = {},
): Promise<AuditListResult> {
  const limit = Math.min(Math.max(pagination.limit ?? 50, 1), 200)
  const where: Record<string, unknown> = {}
  if (filter.entityType) where.entityType = filter.entityType
  if (filter.entityId) where.entityId = filter.entityId
  if (filter.actorId) where.actorId = filter.actorId
  if (filter.action) where.action = filter.action
  if (filter.outcome) where.outcome = filter.outcome

  const rows = await db.auditLog.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: limit + 1,
    ...(pagination.cursor
      ? { cursor: { id: pagination.cursor }, skip: 1 }
      : {}),
    include: { relations: true },
  })

  const hasMore = rows.length > limit
  const slice = hasMore ? rows.slice(0, limit) : rows
  const items: AuditLogRow[] = slice.map((r) => ({
    id: r.id,
    actorId: r.actorId,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId,
    before: r.before,
    after: r.after,
    ip: r.ip,
    userAgent: r.userAgent,
    requestId: r.requestId,
    correlationId: r.correlationId,
    outcome: r.outcome,
    reason: r.reason,
    createdAt: r.createdAt,
    relations: r.relations.map((rel) => ({
      id: rel.id,
      entityType: rel.entityType,
      entityId: rel.entityId,
      userId: rel.userId,
      applicationId: rel.applicationId,
      partnershipId: rel.partnershipId,
    })),
  }))

  return {
    items,
    nextCursor: hasMore ? (slice[slice.length - 1]?.id ?? null) : null,
    hasMore,
  }
}
