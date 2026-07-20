/**
 * PaySwap typed error classes.
 *
 * The base class {@link PaySwapError} carries a `code`, `statusCode`,
 * `details` bag and `requestId` so callers (API routes, workers, admin UIs)
 * can branch deterministically on the error type without parsing free-form
 * messages. The subclasses below capture the canonical PaySwap failure modes:
 *
 *  - {@link PaySwapAuthenticationError}   (401) — bad API key / signature.
 *  - {@link PaySwapValidationError}      (400) — request body failed validation.
 *  - {@link PaySwapNotFoundError}        (404) — wallet / intent / transfer id not found.
 *  - {@link PaySwapRateLimitError}       (429) — too many requests (carries `retryAfter`).
 *  - {@link PaySwapServerError}          (5xx) — PaySwap internal error (retryable).
 *  - {@link PaySwapTimeoutError}         (0)   — request timed out (no HTTP status).
 *  - {@link PaySwapWebhookVerificationError} — webhook signature / timestamp mismatch.
 *
 * Plus two back-compat classes used by the existing provider adapter:
 *  - {@link PaySwapNotConfiguredError} — env vars missing (registry falls back to mock).
 *  - {@link PaySwapApiError} — generic non-2xx response (kept so the old
 *    `src/lib/payment/providers/payswap/errors.ts` re-exports continue to work).
 *
 * Server-only. No `@/lib/*` imports — these are pure data classes.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Options
// ─────────────────────────────────────────────────────────────────────────────

export interface PaySwapErrorOptions {
  /** Stable machine-readable code (e.g. `PAYSWAP_AUTHENTICATION_ERROR`). */
  code?: string
  /** HTTP status code (0 for non-HTTP failures like timeouts). */
  statusCode?: number
  /** Upstream response body (best-effort parsed JSON). */
  details?: unknown
  /** Local request id (correlates with `X-Request-Id` header + logs). */
  requestId?: string | null
}

// Back-compat alias (old `errors.ts` exported this name).
export type PaySwapApiErrorOptions = PaySwapErrorOptions

// ─────────────────────────────────────────────────────────────────────────────
// Base
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Base class for every PaySwap failure. Never throw a raw `Error` from the
 * PaySwap SDK — throw a subclass (or {@link PaySwapApiError} for the generic
 * case) so callers can `instanceof PaySwapError` and read `code` / `statusCode`.
 */
export class PaySwapError extends Error {
  readonly code: string
  readonly statusCode: number
  readonly details?: unknown
  readonly requestId: string | null

  constructor(message: string, opts?: PaySwapErrorOptions) {
    super(message)
    this.name = 'PaySwapError'
    this.code = opts?.code ?? 'PAYSWAP_ERROR'
    this.statusCode = opts?.statusCode ?? 500
    this.details = opts?.details
    this.requestId = opts?.requestId ?? null
    // Restore the prototype chain — required when subclassing built-in Error
    // under ES5/ES2015 targeting so `instanceof` keeps working.
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Typed subclasses
// ─────────────────────────────────────────────────────────────────────────────

/** 401 — bad API key, missing signature, or HMAC mismatch on a request. */
export class PaySwapAuthenticationError extends PaySwapError {
  constructor(
    message: string,
    opts?: PaySwapErrorOptions,
  ) {
    super(message, {
      ...opts,
      code: opts?.code ?? 'PAYSWAP_AUTHENTICATION_ERROR',
      statusCode: 401,
    })
    this.name = 'PaySwapAuthenticationError'
  }
}

/** 400 — request body failed PaySwap's validation. */
export class PaySwapValidationError extends PaySwapError {
  constructor(
    message: string,
    opts?: PaySwapErrorOptions,
  ) {
    super(message, {
      ...opts,
      code: opts?.code ?? 'PAYSWAP_VALIDATION_ERROR',
      statusCode: 400,
    })
    this.name = 'PaySwapValidationError'
  }
}

/** 404 — wallet / intent / transfer / transaction id not found at PaySwap. */
export class PaySwapNotFoundError extends PaySwapError {
  constructor(
    message: string,
    opts?: PaySwapErrorOptions,
  ) {
    super(message, {
      ...opts,
      code: opts?.code ?? 'PAYSWAP_NOT_FOUND',
      statusCode: 404,
    })
    this.name = 'PaySwapNotFoundError'
  }
}

/**
 * 429 — PaySwap rate limit hit. Carries `retryAfter` (seconds) if PaySwap
 * included a `Retry-After` header in the response.
 */
export class PaySwapRateLimitError extends PaySwapError {
  readonly retryAfter: number | null

  constructor(
    message: string,
    opts?: PaySwapErrorOptions & { retryAfter?: number },
  ) {
    super(message, {
      ...opts,
      code: opts?.code ?? 'PAYSWAP_RATE_LIMIT',
      statusCode: 429,
    })
    this.name = 'PaySwapRateLimitError'
    this.retryAfter = opts?.retryAfter ?? null
  }
}

/** 5xx — PaySwap internal error. Retryable by the client. */
export class PaySwapServerError extends PaySwapError {
  constructor(
    message: string,
    opts?: PaySwapErrorOptions,
  ) {
    super(message, {
      ...opts,
      code: opts?.code ?? 'PAYSWAP_SERVER_ERROR',
      statusCode: opts?.statusCode ?? 502,
    })
    this.name = 'PaySwapServerError'
  }
}

/** Request timed out (no HTTP status — `statusCode` defaults to 0). */
export class PaySwapTimeoutError extends PaySwapError {
  constructor(
    message: string,
    opts?: PaySwapErrorOptions,
  ) {
    super(message, {
      ...opts,
      code: opts?.code ?? 'PAYSWAP_TIMEOUT',
      statusCode: 0,
    })
    this.name = 'PaySwapTimeoutError'
  }
}

/** Webhook signature / timestamp mismatch (raised by `webhooks.parseWebhook`). */
export class PaySwapWebhookVerificationError extends PaySwapError {
  constructor(
    message: string,
    opts?: PaySwapErrorOptions,
  ) {
    super(message, {
      ...opts,
      code: opts?.code ?? 'PAYSWAP_WEBHOOK_VERIFICATION_FAILED',
      statusCode: 401,
    })
    this.name = 'PaySwapWebhookVerificationError'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Back-compat classes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when PaySwap env vars (`PAYSWAP_API_KEY`, `PAYSWAP_API_URL`) are not
 * present. Non-fatal at boot — the registry treats it as "skip registration,
 * fall back to mock".
 *
 * NOTE: extends `Error` (NOT {@link PaySwapError}) to preserve the historical
 * `instanceof PaySwapNotConfiguredError` check used by the registry. The
 * `code` property is set to `'PAYSWAP_NOT_CONFIGURED'` for log scavengers.
 */
export class PaySwapNotConfiguredError extends Error {
  readonly code = 'PAYSWAP_NOT_CONFIGURED'
  readonly statusCode = 500
  constructor(
    message = 'PaySwap is not configured (PAYSWAP_API_KEY / PAYSWAP_API_URL missing).',
  ) {
    super(message)
    this.name = 'PaySwapNotConfiguredError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

/**
 * Generic PaySwap API error (raised by `PaySwapClient.request` for any non-2xx
 * response after retries are exhausted, or for unrecoverable network
 * failures). Carries the upstream `statusCode`, `code`, response body
 * (`details`) and the local `requestId` so support / finance teams can
 * correlate with PaySwap logs.
 *
 * Kept as a distinct subclass (instead of using {@link PaySwapServerError} for
 * everything) so the existing provider adapter's `instanceof PaySwapApiError`
 * branches keep working unchanged.
 */
export class PaySwapApiError extends PaySwapError {
  constructor(
    message: string,
    opts: PaySwapErrorOptions,
  ) {
    super(message, opts)
    this.name = 'PaySwapApiError'
  }
}
