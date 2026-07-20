/**
 * Centralized API error hierarchy.
 *
 * Every error thrown inside an API route handler (or the middleware stack in
 * `@/lib/api/middleware`) should be one of the classes exported here so the
 * `errorBoundary` middleware can map it to a deterministic HTTP status +
 * problem+json body.
 *
 * Coordination notes:
 *  - `AuthError` already lives in `@/lib/auth/session` (used by
 *    `requireUser` / `requirePermission`). We re-export it here so routes
 *    have a single import surface.
 *  - `NotFoundError` already lives in `@/lib/domain-engine/state-machines`
 *    (used by every `advanceX` helper). We re-export it here.
 *  - `PaymentError` / `InsufficientFundsError` / `IdempotencyConflictError`
 *    live in `@/lib/payment/errors` — re-exported here.
 *  - `InvalidTransitionError` lives in `@/lib/state-machine` — re-exported
 *    here.
 *
 * Server-only. No routes. No tests.
 */

// Re-export existing error classes so callers have one import surface.
export { AuthError } from '@/lib/auth/session'
export { NotFoundError } from '@/lib/domain-engine/state-machines'
export {
  PaymentError,
  InsufficientFundsError,
  IdempotencyConflictError,
} from '@/lib/payment/errors'
export { InvalidTransitionError } from '@/lib/state-machine'

// Import for instanceof checks inside the errorBoundary middleware.
import { AuthError } from '@/lib/auth/session'
import { NotFoundError } from '@/lib/domain-engine/state-machines'
import {
  PaymentError,
  InsufficientFundsError,
  IdempotencyConflictError,
} from '@/lib/payment/errors'
import { InvalidTransitionError } from '@/lib/state-machine'

// Re-export as a typed bag so `import { ALL_API_ERRORS }` is possible.
// (Kept as values for runtime instanceof, not just types.)
export const API_ERROR_CLASSES = {
  AuthError,
  NotFoundError,
  PaymentError,
  InsufficientFundsError,
  IdempotencyConflictError,
  InvalidTransitionError,
} as const

// ─────────────────────────────────────────────────────────────────────────────
// ApiError — base class for the NEW centralized hierarchy.
// ─────────────────────────────────────────────────────────────────────────────

export interface ApiErrorDetails {
  [key: string]: unknown
}

export interface ApiErrorInit {
  code?: string
  statusCode?: number
  details?: ApiErrorDetails
}

/**
 * Base class for every API-layer error. Carries a `statusCode` (HTTP),
 * a `code` (machine-readable string), and an optional `details` bag of
 * structured context safe to surface in problem+json responses.
 */
export class ApiError extends Error {
  readonly code: string
  readonly statusCode: number
  readonly details?: ApiErrorDetails

  constructor(message: string, opts?: ApiErrorInit) {
    super(message)
    this.name = 'ApiError'
    this.code = opts?.code ?? 'API_ERROR'
    this.statusCode = opts?.statusCode ?? 500
    this.details = opts?.details
    // Restore prototype chain (Error subclass quirk under ES5 targets).
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

/**
 * Thrown when a user is authenticated but lacks the role/permission for the
 * operation. HTTP 403.
 */
export class ForbiddenError extends ApiError {
  constructor(message: string, details?: ApiErrorDetails) {
    super(message, { code: 'FORBIDDEN', statusCode: 403, details })
    this.name = 'ForbiddenError'
  }
}

/**
 * Thrown when request body/query/path validation fails. Carries per-field
 * details for the client. HTTP 400.
 */
export class ValidationError extends ApiError {
  readonly fieldErrors: Record<string, string[]>

  constructor(
    message: string,
    fieldErrors: Record<string, string[]> = {},
    details?: ApiErrorDetails,
  ) {
    super(message, {
      code: 'VALIDATION_ERROR',
      statusCode: 400,
      details: { ...(details ?? {}), fieldErrors },
    })
    this.name = 'ValidationError'
    this.fieldErrors = fieldErrors
  }
}

/**
 * Thrown when a request conflicts with the current state of the resource
 * (other than a state-machine or idempotency conflict). HTTP 409.
 */
export class ConflictError extends ApiError {
  constructor(message: string, details?: ApiErrorDetails) {
    super(message, { code: 'CONFLICT', statusCode: 409, details })
    this.name = 'ConflictError'
  }
}

/**
 * Thrown by the rate-limiter when a client exceeds its quota. HTTP 429.
 */
export class RateLimitError extends ApiError {
  readonly retryAfter: number

  constructor(message: string, retryAfter: number, details?: ApiErrorDetails) {
    super(message, {
      code: 'RATE_LIMIT_EXCEEDED',
      statusCode: 429,
      details: { ...(details ?? {}), retryAfter },
    })
    this.name = 'RateLimitError'
    this.retryAfter = retryAfter
  }
}
