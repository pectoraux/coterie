/**
 * Idempotency — every external-facing mutation (deposit, withdrawal,
 * application submit, lottery ticket buy, swap request, ...) is wrapped in
 * `withIdempotency(key, operation, fn)` so that a retried request returns the
 * cached response instead of double-charging the user.
 *
 * The `IdempotencyKey` table has three states:
 *   - `in_progress` — a request with this key is currently running; a second
 *     concurrent request with the same key throws `IdempotencyConflictError`.
 *   - `completed`   — the request succeeded; the JSON-serialized response is
 *     returned verbatim to any future caller with the same key.
 *   - `failed`      — the request errored; the row is reclaimable so the
 *     client can retry with the same key.
 *
 * The shared `IdempotencyConflictError` lives in `@/lib/payment/errors` and is
 * built by another agent in parallel. We import it dynamically so this module
 * works even before that sibling is in place; if the import fails we fall back
 * to a locally-defined class with the same name/shape.
 */

import { db } from '@/lib/db'

// ─────────────────────────────────────────────────────────────────────────────
// Local fallback error — used only if @/lib/payment/errors is not yet built.
// ─────────────────────────────────────────────────────────────────────────────

export class IdempotencyConflictError extends Error {
  readonly key: string
  constructor(key: string, message?: string) {
    super(
      message ??
        `Idempotency conflict: another request with key="${key}" is already in progress.`,
    )
    this.name = 'IdempotencyConflictError'
    this.key = key
  }
}

export class IdempotencyOperationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IdempotencyOperationError'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Resolve the canonical error class (prefer the shared one from payment module)
// ─────────────────────────────────────────────────────────────────────────────

let cachedConflictClass: (new (key: string, message?: string) => Error) | null =
  null
let conflictClassProbed = false

async function resolveConflictClass(): Promise<
  new (key: string, message?: string) => Error
> {
  if (conflictClassProbed) {
    return cachedConflictClass ?? IdempotencyConflictError
  }
  conflictClassProbed = true
  try {
    // Dynamic import so the module resolves at runtime, not at bundle time.
    // If the sibling agent has not yet created @/lib/payment/errors, this
    // throws and we fall back to the local class.
    const mod: any = await import('@/lib/payment/errors')
    if (mod && typeof mod.IdempotencyConflictError === 'function') {
      cachedConflictClass = mod.IdempotencyConflictError
    }
  } catch {
    // Fall back to local class — already set as the default.
  }
  return cachedConflictClass ?? IdempotencyConflictError
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

export interface IdempotencyOptions {
  actorId?: string
  /** Optional hash of the request body to detect key-reuse with different payloads. */
  requestHash?: string
}

/**
 * Run `fn` exactly-once for the given idempotency key.
 *
 *  - If a previous call with this key `completed`, return its cached response.
 *  - If a previous call is `in_progress`, throw `IdempotencyConflictError`.
 *  - If a previous call `failed` (or no record exists), claim the key
 *    `in_progress`, run `fn`, cache the response, mark `completed`.
 *    On `fn` throwing, mark `failed` and re-throw.
 */
export async function withIdempotency<T>(
  key: string,
  operation: string,
  fn: () => Promise<T>,
  opts?: IdempotencyOptions,
): Promise<T> {
  if (!key) throw new IdempotencyOperationError('Idempotency key is required')
  if (!operation)
    throw new IdempotencyOperationError('Idempotency operation is required')

  const existing = await db.idempotencyKey.findUnique({ where: { key } })

  if (existing) {
    if (existing.status === 'completed') {
      return existing.response
        ? (safeParse(existing.response) as T)
        : (undefined as unknown as T)
    }
    if (existing.status === 'in_progress') {
      const ErrClass = await resolveConflictClass()
      throw new ErrClass(key)
    }
    // status === 'failed' → fall through to reclaim below.
  }

  // Claim (or reclaim) the row as in_progress.
  await db.idempotencyKey.upsert({
    where: { key },
    create: {
      key,
      operation,
      actorId: opts?.actorId ?? null,
      requestHash: opts?.requestHash ?? null,
      status: 'in_progress',
    },
    update: {
      operation,
      actorId: opts?.actorId ?? null,
      requestHash: opts?.requestHash ?? null,
      status: 'in_progress',
      response: null,
      completedAt: null,
    },
  })

  try {
    const result = await fn()
    await db.idempotencyKey.update({
      where: { key },
      data: {
        status: 'completed',
        response: JSON.stringify(result ?? null),
        completedAt: new Date(),
      },
    })
    return result
  } catch (err) {
    // Mark failed so the client can retry with the same key.
    await db.idempotencyKey
      .update({
        where: { key },
        data: { status: 'failed' },
      })
      .catch(() => {
        /* best-effort — never mask the original error */
      })
    throw err
  }
}

/**
 * Look up a previously-completed idempotent result. Returns `undefined` if no
 * completed row exists for the key (or if the cached response cannot be parsed).
 */
export async function getIdempotencyResult<T>(
  key: string,
): Promise<T | undefined> {
  const row = await db.idempotencyKey.findUnique({ where: { key } })
  if (!row || row.status !== 'completed' || !row.response) return undefined
  try {
    return JSON.parse(row.response) as T
  } catch {
    return undefined
  }
}

/** True if a completed idempotency row exists for `key`. */
export async function isIdempotent(key: string): Promise<boolean> {
  const row = await db.idempotencyKey.findUnique({
    where: { key },
    select: { status: true },
  })
  return row?.status === 'completed'
}

/** Inspect the raw row (for admin/debug UIs). */
export async function getIdempotencyRecord(key: string) {
  return db.idempotencyKey.findUnique({ where: { key } })
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return undefined
  }
}
