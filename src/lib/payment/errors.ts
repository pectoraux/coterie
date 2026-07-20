/**
 * Typed error hierarchy for the payment subsystem.
 *
 * Every error thrown by the payment layer is a `PaymentError` (or a subclass)
 * so callers can branch on `code` / `statusCode` deterministically instead of
 * parsing free-form error messages. The `details` bag carries structured
 * context (wallet id, requested amount, provider ref, …) safe to surface in
 * API responses or log to the outbox.
 *
 * `IdempotencyConflictError` is the canonical class referenced by the events
 * module (`@/lib/events/idempotency.ts`); its constructor is intentionally
 * permissive (the second argument may be either an options object, for our own
 * code, or omitted) so the events module can construct it with just a key.
 */

export interface PaymentErrorDetails {
  [key: string]: unknown
}

export interface PaymentErrorOptions {
  code?: string
  statusCode?: number
  details?: PaymentErrorDetails
}

/** Base class for every payment-layer failure. Never throw a raw `Error`. */
export class PaymentError extends Error {
  readonly code: string
  readonly statusCode: number
  readonly details?: PaymentErrorDetails

  constructor(message: string, opts?: PaymentErrorOptions) {
    super(message)
    this.name = 'PaymentError'
    this.code = opts?.code ?? 'PAYMENT_ERROR'
    this.statusCode = opts?.statusCode ?? 500
    this.details = opts?.details
    // Restore the prototype chain — required when subclassing built-in Error
    // under ES5/ES2015 targeting so `instanceof` keeps working.
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

/**
 * Thrown when a wallet has insufficient free (unlocked) balance for a debit,
 * lock, transfer or withdrawal. HTTP 422 — the request is well-formed but the
 * financial state cannot satisfy it.
 */
export class InsufficientFundsError extends PaymentError {
  constructor(message: string, details?: PaymentErrorDetails) {
    super(message, {
      code: 'INSUFFICIENT_FUNDS',
      statusCode: 422,
      details,
    })
    this.name = 'InsufficientFundsError'
  }
}

/**
 * Thrown when an idempotency key is reused for a different operation, or when
 * a second concurrent request tries to use a key that is already `in_progress`.
 * HTTP 409 — the caller should not retry with the same key concurrently.
 */
export class IdempotencyConflictError extends PaymentError {
  constructor(message: string, details?: PaymentErrorDetails) {
    super(message, {
      code: 'IDEMPOTENCY_CONFLICT',
      statusCode: 409,
      details,
    })
    this.name = 'IdempotencyConflictError'
  }
}

/**
 * Thrown when a provider webhook signature cannot be verified, or when the
 * payload cannot be parsed into the canonical event envelope. HTTP 400.
 */
export class WebhookVerificationError extends PaymentError {
  constructor(message: string, details?: PaymentErrorDetails) {
    super(message, {
      code: 'WEBHOOK_VERIFICATION_FAILED',
      statusCode: 400,
      details,
    })
    this.name = 'WebhookVerificationError'
  }
}

/**
 * Thrown when a provider does not implement an operation declared on the
 * {@link PaymentProvider} interface. HTTP 400 — the request asked for
 * something the active provider cannot do.
 *
 * Canonical example: the {@link PaySwapPaymentProvider} (a real blockchain
 * payment processor) refuses `mintTokens` / `burnTokens` because PaySwap
 * mints/burns as a *side effect* of deposit/withdrawal intents, delivered
 * via webhook. The mock provider implements them for local dev, but a real
 * provider must NEVER let the application mint or burn tokens directly —
 * that would break the audit invariant (the app's ledger is authoritative
 * for *intent*, the provider is authoritative for *execution*).
 */
export class UnsupportedOperationError extends PaymentError {
  constructor(message: string, details?: PaymentErrorDetails) {
    super(message, {
      code: 'UNSUPPORTED_OPERATION',
      statusCode: 400,
      details,
    })
    this.name = 'UnsupportedOperationError'
  }
}
