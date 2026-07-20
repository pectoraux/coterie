/**
 * Error tracking — structured log + optional Sentry forward + audit row.
 *
 * `captureError(error, context?)` is the canonical entry point for any
 * unhandled error in business logic. It:
 *   1. Logs a structured `error` entry via {@link logger}.
 *   2. If `SENTRY_DSN` is set AND `@sentry/nextjs` is installed, forwards
 *      the error to Sentry. The dependency is optional — we don't add
 *      `@sentry/nextjs` to the project; if it's present, we use it.
 *   3. Writes an AuditLog row (action `system.error`, outcome `failure`)
 *      so admins can see errors in the audit feed.
 *
 * `captureException` is an alias.
 *
 * Server-only.
 */

import { logger } from './logger'
import { auditLog } from '@/lib/audit'

export interface ErrorContext {
  requestId?: string
  userId?: string
  correlationId?: string
  /** Free-form metadata — any JSON-serializable fields. */
  meta?: Record<string, unknown>
  /** The component / module where the error originated. */
  component?: string
}

let sentryChecked = false
let sentryAvailable = false
let sentryCapture: ((err: unknown, context?: Record<string, unknown>) => void) | null = null

async function probeSentry(): Promise<void> {
  if (sentryChecked) return
  sentryChecked = true
  if (!process.env.SENTRY_DSN) return
  try {
    // Dynamic import — only loads @sentry/nextjs if it's installed.
    // The dependency is OPTIONAL — we don't add it to package.json. If
    // it's absent, the import throws and we silently skip Sentry.
    // @ts-expect-error — TS can't see the optional @sentry/nextjs types
    // (the package isn't installed in this project).
    const sentry = await import('@sentry/nextjs')
    sentryAvailable = true
    sentryCapture = (err, context) => {
      try {
        sentry.captureException(err, context ? { extra: context } : undefined)
      } catch {
        // swallow
      }
    }
  } catch {
    sentryAvailable = false
  }
}

export async function captureError(
  error: unknown,
  context: ErrorContext = {},
): Promise<void> {
  const err = error instanceof Error ? error : new Error(String(error))
  const meta = {
    ...(context.meta ?? {}),
    ...(context.component ? { component: context.component } : {}),
    name: err.name,
    message: err.message,
    stack: err.stack,
  }

  // 1. Structured log.
  logger
    .withContext({
      requestId: context.requestId,
      userId: context.userId,
      correlationId: context.correlationId,
    })
    .error(err.message, meta)

  // 2. Optional Sentry forward.
  await probeSentry()
  if (sentryAvailable && sentryCapture) {
    sentryCapture(err, meta)
  }

  // 3. Audit row — best-effort.
  try {
    await auditLog({
      action: 'system.error',
      entityType: context.component ?? 'System',
      entityId: context.requestId ?? 'unknown',
      actorId: context.userId ?? null,
      outcome: 'failure',
      reason: `${err.name}: ${err.message}`,
      after: meta,
      requestId: context.requestId ?? null,
      correlationId: context.correlationId ?? null,
    })
  } catch {
    // swallow — never block on audit logging
  }
}

/** Alias for `captureError`. */
export const captureException = captureError
