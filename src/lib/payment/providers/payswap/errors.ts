/**
 * PaySwap-provider error types.
 *
 * These are PaySwap-specific and live alongside the provider (NOT in the
 * generic `payment/errors.ts`) because they describe PaySwap API / config
 * failures that the rest of the payment subsystem never sees — the
 * {@link PaySwapPaymentProvider} adapter translates them into the generic
 * `PaymentError` hierarchy where appropriate.
 *
 * The two exported classes:
 *  - `PaySwapNotConfiguredError` — thrown by `createPaySwapClient()` (and
 *    therefore by any method on the provider) when `PAYSWAP_API_KEY` /
 *    `PAYSWAP_API_URL` are missing. The registry catches this at registration
 *    time and silently falls back to the mock provider so local dev works
 *    without PaySwap credentials.
 *  - `PaySwapApiError` — thrown by `PaySwapClient.request` for any non-2xx
 *    PaySwap API response or unrecoverable network failure. Carries the
 *    upstream `statusCode`, `code`, response body (`details`) and the local
 *    `requestId` so support / finance teams can correlate with PaySwap logs.
 */

export interface PaySwapApiErrorOptions {
  statusCode: number
  code: string
  details?: unknown
  requestId?: string | null
}

/**
 * Raised when PaySwap env vars (`PAYSWAP_API_KEY`, `PAYSWAP_API_URL`) are not
 * present. Non-fatal at boot — the registry treats it as "skip registration,
 * fall back to mock".
 */
export class PaySwapNotConfiguredError extends Error {
  readonly code = 'PAYSWAP_NOT_CONFIGURED'
  constructor(message = 'PaySwap is not configured (PAYSWAP_API_KEY / PAYSWAP_API_URL missing).') {
    super(message)
    this.name = 'PaySwapNotConfiguredError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

/**
 * Raised on any PaySwap API failure (HTTP non-2xx after retries, network
 * timeout, JSON parse error). Carries the upstream status / code / body so
 * the caller can surface a structured error to the API client and to the
 * `AuditLog` / outbox.
 */
export class PaySwapApiError extends Error {
  readonly statusCode: number
  readonly code: string
  readonly details?: unknown
  readonly requestId: string | null

  constructor(message: string, opts: PaySwapApiErrorOptions) {
    super(message)
    this.name = 'PaySwapApiError'
    this.statusCode = opts.statusCode
    this.code = opts.code
    this.details = opts.details
    this.requestId = opts.requestId ?? null
    Object.setPrototypeOf(this, new.target.prototype)
  }
}
