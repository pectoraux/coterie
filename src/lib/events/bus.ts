/**
 * EventBus — the heart of Coterie's event-driven architecture.
 *
 * Two responsibilities:
 *
 *  1. APPEND: aggregates call `append(tx, ev)` inside their own Prisma
 *     transaction so that the OutboxEvent row commits atomically with the
 *     aggregate mutation (the "transactional outbox" pattern). No event is
 *     ever emitted without its corresponding state change surviving.
 *
 *  2. DISPATCH: a worker (cron / after-request hook / background poller)
 *     calls `dispatchPending()` to drain the outbox. Pending or retryable
 *     (failed, attempts < MAX) rows are claimed, their registered handlers
 *     are invoked outside the dispatcher transaction, and the row is marked
 *     `dispatched`, `failed`, or — after MAX_ATTEMPTS — `dead_letter`.
 *
 * Handlers MUST be idempotent: they receive `eventId` and should check the
 * IdempotencyKey table (see idempotency.ts) before performing side effects.
 */

import { db } from '@/lib/db'
import type { DomainEvent, EventMetadata } from './types'

// Prisma transaction client type — derived from db.$transaction's callback signature.
export type PrismaTransaction = Parameters<Parameters<typeof db['$transaction']>[0]>[0]

// ─────────────────────────────────────────────────────────────────────────────
// Public input shapes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The shape expected by `EventBus.append`. Wallet-service and other agents
 * call `append` with this object (string `eventType`, structured `payload`).
 */
export interface OutboxEventInput {
  eventType: string
  aggregateType: string
  aggregateId: string
  actorId?: string | null
  /** Structured payload — JSON.stringified internally. */
  payload: unknown
  /** Structured metadata — JSON.stringified internally. */
  metadata?: EventMetadata | Record<string, unknown> | null
  applicationId?: string | null
  partnershipId?: string | null
}

/**
 * The event shape handlers receive. `eventId` is the OutboxEvent id and
 * should be used as the idempotency key by side-effecting handlers.
 */
export interface DispatchedEvent {
  eventId: string
  eventType: string
  aggregateType: string
  aggregateId: string
  actorId?: string
  payload: any
  metadata?: Record<string, unknown>
  applicationId?: string
  partnershipId?: string
  createdAt: Date
  attempts: number
}

export type EventHandler = (event: DispatchedEvent) => Promise<void>

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const MAX_ATTEMPTS = 5
const LAST_ERROR_MAX_LEN = 2000
const STATES = {
  PENDING: 'pending',
  DISPATCHED: 'dispatched',
  FAILED: 'failed',
  DEAD_LETTER: 'dead_letter',
} as const

// ─────────────────────────────────────────────────────────────────────────────
// EventBus
// ─────────────────────────────────────────────────────────────────────────────

export class EventBus {
  private handlers = new Map<string, EventHandler[]>()
  private registered = false

  /**
   * Register a handler for an event type. Multiple handlers per type are
   * allowed and are invoked in registration order.
   */
  register(eventType: string, handler: EventHandler): void {
    const list = this.handlers.get(eventType) ?? []
    list.push(handler)
    this.handlers.set(eventType, list)
  }

  /**
   * Bulk-register handlers from a map. Values can be a single handler or an
   * array of handlers.
   */
  registerAll(map: Record<string, EventHandler | EventHandler[]>): void {
    for (const [k, v] of Object.entries(map)) {
      if (Array.isArray(v)) {
        for (const h of v) this.register(k, h)
      } else {
        this.register(k, v)
      }
    }
  }

  /** For diagnostics/tests. */
  listHandlers(eventType: string): EventHandler[] {
    return [...(this.handlers.get(eventType) ?? [])]
  }

  /** Mark core handlers as registered (prevents double-registration at startup). */
  markRegistered(): void {
    this.registered = true
  }

  isRegistered(): boolean {
    return this.registered
  }

  /**
   * Append a single event to the outbox INSIDE the supplied transaction.
   * The caller controls commit/rollback; this method only performs the write.
   */
  async append(
    tx: PrismaTransaction,
    ev: OutboxEventInput,
  ): Promise<void> {
    await tx.outboxEvent.create({
      data: {
        eventType: ev.eventType,
        aggregateType: ev.aggregateType,
        aggregateId: ev.aggregateId,
        actorId: ev.actorId ?? null,
        payload:
          typeof ev.payload === 'string'
            ? ev.payload
            : JSON.stringify(ev.payload ?? {}),
        metadata: ev.metadata ? JSON.stringify(ev.metadata) : null,
        state: STATES.PENDING,
        attempts: 0,
        applicationId: ev.applicationId ?? null,
        partnershipId: ev.partnershipId ?? null,
      },
    })
  }

  /** Append many events inside the supplied transaction. */
  async appendMany(
    tx: PrismaTransaction,
    events: OutboxEventInput[],
  ): Promise<void> {
    if (!events || events.length === 0) return
    // Sequential to keep ordering deterministic within the tx.
    for (const ev of events) {
      await this.append(tx, ev)
    }
  }

  /**
   * Convenience: append a fully-typed DomainEvent. The caller still owns the
   * transaction; we just unwrap the typed event into the OutboxEventInput shape.
   */
  async appendDomainEvent(tx: PrismaTransaction, ev: DomainEvent): Promise<void> {
    await this.append(tx, {
      eventType: ev.type,
      aggregateType: ev.aggregateType,
      aggregateId: ev.aggregateId,
      actorId: ev.actorId,
      payload: ev.payload,
      metadata: ev.metadata,
    })
  }

  /**
   * Drain the outbox: claim a batch of pending-or-retryable rows and dispatch
   * each to its registered handlers. Returns the number of rows processed.
   *
   * Implementation notes:
   *  - SQLite has no `SELECT ... FOR UPDATE`; we wrap the batch read in a
   *    transaction to establish a consistent snapshot, then process each row
   *    outside that transaction (handlers may start their own transactions
   *    and must not be nested).
   *  - Rows in state `failed` with attempts < MAX are retried; rows that hit
   *    MAX_ATTEMPTS are moved to `dead_letter` and never picked up again.
   *  - Concurrent dispatchers may pick the same row; handlers MUST be
   *    idempotent (use `event.eventId` as an idempotency key).
   */
  async dispatchPending(limit = 50): Promise<number> {
    // Claim a batch atomically (snapshot read inside a tx).
    const batch = await db.$transaction(async (tx) => {
      return tx.outboxEvent.findMany({
        where: {
          state: { in: [STATES.PENDING, STATES.FAILED] },
        },
        orderBy: { createdAt: 'asc' },
        take: Math.max(1, Math.min(limit, 500)),
      })
    })

    if (batch.length === 0) return 0

    let processed = 0
    for (const row of batch) {
      processed++
      await this.processOne(row)
    }
    return processed
  }

  /** Dispatch a single outbox row by id. Useful for manual replay. */
  async dispatchOne(eventId: string): Promise<void> {
    const row = await db.outboxEvent.findUnique({ where: { id: eventId } })
    if (!row) return
    await this.processOne(row)
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Internal
  // ───────────────────────────────────────────────────────────────────────────

  private async processOne(row: {
    id: string
    eventType: string
    aggregateType: string
    aggregateId: string
    actorId: string | null
    payload: string
    metadata: string | null
    applicationId: string | null
    partnershipId: string | null
    attempts: number
    state: string
    createdAt: Date
  }): Promise<void> {
    const handlers = this.handlers.get(row.eventType) ?? []
    const nextAttempts = (row.attempts ?? 0) + 1

    const dispatched: DispatchedEvent = {
      eventId: row.id,
      eventType: row.eventType,
      aggregateType: row.aggregateType,
      aggregateId: row.aggregateId,
      actorId: row.actorId ?? undefined,
      payload: safeParse(row.payload),
      metadata: row.metadata ? safeParse(row.metadata) : undefined,
      applicationId: row.applicationId ?? undefined,
      partnershipId: row.partnershipId ?? undefined,
      createdAt: row.createdAt,
      attempts: row.attempts ?? 0,
    }

    try {
      // Invoke all registered handlers in order. A throw from ANY handler
      // marks the whole event failed (so it can be retried). Handlers are
      // expected to be defensive internally (see handlers.ts).
      for (const h of handlers) {
        await h(dispatched)
      }
      await db.outboxEvent.update({
        where: { id: row.id },
        data: {
          state: STATES.DISPATCHED,
          attempts: nextAttempts,
          dispatchedAt: new Date(),
          lastError: null,
        },
      })
    } catch (err: unknown) {
      const errorMsg = err instanceof Error
        ? `${err.name}: ${err.message}`
        : String(err)
      const newState =
        nextAttempts >= MAX_ATTEMPTS ? STATES.DEAD_LETTER : STATES.FAILED
      await db.outboxEvent.update({
        where: { id: row.id },
        data: {
          state: newState,
          attempts: nextAttempts,
          lastError: errorMsg.slice(0, LAST_ERROR_MAX_LEN),
        },
      })
      // Swallow — the dispatcher must never crash on a single bad event.
      // The error is recorded on the row for inspection.
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function safeParse(s: string | null | undefined): any {
  if (!s) return {}
  try {
    return JSON.parse(s)
  } catch {
    return { _raw: s }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Singleton
// ─────────────────────────────────────────────────────────────────────────────

export const eventBus = new EventBus()
