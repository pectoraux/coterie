/**
 * PaySwap payment operations.
 *
 * Thin wrappers around PaySwap's `/payments/intents` REST endpoints. Each
 * function takes a {@link PaySwapClient} instance and returns the typed
 * response.
 *
 * Endpoints:
 *  - `POST /payments/intents`                          — createPaymentIntent
 *  - `GET  /payments/intents/{intentId}`               — getPaymentIntent
 *  - `POST /payments/intents/{intentId}/confirm`       — confirmPayment
 *  - `POST /payments/intents/{intentId}/cancel`        — cancelPayment
 *  - `POST /payments/intents/{intentId}/refund`        — refundPayment
 *  - `GET  /payments/intents/{intentId}/status`        — getPaymentStatus
 *
 * CRITICAL: the app NEVER mints tokens. PaySwap mints twin tokens as a side
 * effect of a successful `payment.completed` webhook. The app only creates
 * the intent here and waits for the webhook.
 *
 * Server-only.
 */

import type { PaySwapClient } from './client'
import type {
  PaySwapPaymentIntent,
  PaySwapRefund,
  PaySwapPaymentStatus,
  PaymentMethod,
  MobileMoneyProvider,
} from './types'

// ─────────────────────────────────────────────────────────────────────────────
// createPaymentIntent
// ─────────────────────────────────────────────────────────────────────────────

export interface CreatePaymentIntentParams {
  walletId: string
  amount: number
  currency: string
  method: PaymentMethod
  /** Required when `method=MOBILE_MONEY` — routes the charge to the MNO. */
  mobileMoneyProvider?: MobileMoneyProvider
  /** URL PaySwap redirects to after the hosted checkout completes. */
  returnUrl?: string
  /** Arbitrary metadata echoed back on the intent + webhook events. */
  metadata?: Record<string, unknown>
  /** Idempotency key (auto-generated if not provided for POST). */
  idempotencyKey?: string
}

/**
 * Create a payment intent. PaySwap charges the fiat amount via its own
 * integrations (Stripe / PayPal / Flutterwave / mobile-money / bank) and
 * mints the 1:1 twin tokens into the wallet on success — the app does NOT
 * call any "mint" endpoint.
 *
 * PaySwap contract: `POST /payments/intents` →
 * `{ intentId, status, amount, currency, method, hostedUrl?, clientSecret?, metadata? }`.
 *
 *  - If `hostedUrl` is present, the UI should redirect the user there to
 *    complete the fiat payment (Stripe-like hosted checkout).
 *  - If only `clientSecret` is present, the UI embeds PaySwap's drop-in
 *    element using the secret.
 *  - If `status='succeeded'` immediately, the charge was captured synchronously
 *    (rare — usually for saved payment methods).
 *
 * For withdrawals, use `createWithdrawalRequest` on the client (legacy
 * `POST /withdrawals` endpoint) — PaySwap is unifying deposits + withdrawals
 * under `/payments/intents` but the withdrawal variant isn't shipped yet.
 */
export async function createPaymentIntent(
  client: PaySwapClient,
  params: CreatePaymentIntentParams,
): Promise<PaySwapPaymentIntent> {
  return client.post<PaySwapPaymentIntent>(
    '/v1/payments/intents',
    {
      walletId: params.walletId,
      amount: params.amount,
      currency: params.currency,
      method: params.method,
      ...(params.mobileMoneyProvider
        ? { mobileMoneyProvider: params.mobileMoneyProvider }
        : {}),
      ...(params.returnUrl ? { returnUrl: params.returnUrl } : {}),
      ...(params.metadata ? { metadata: params.metadata } : {}),
    },
    { idempotencyKey: params.idempotencyKey },
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// getPaymentIntent
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Poll a payment intent's status. PaySwap contract:
 * `GET /payments/intents/{intentId}` → the full intent object.
 *
 * Used by the polling fallback (payment-webhook-worker) when webhooks are
 * delayed beyond `PAYMENT_INTENT_POLL_TIMEOUT_MS`.
 */
export async function getPaymentIntent(
  client: PaySwapClient,
  intentId: string,
): Promise<PaySwapPaymentIntent> {
  return client.get<PaySwapPaymentIntent>(
    `/v1/payments/intents/${encodeURIComponent(intentId)}`,
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// confirmPayment
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Confirm a payment intent (rare — used when PaySwap requires a server-side
 * confirm step, e.g. 3DS). PaySwap contract:
 * `POST /payments/intents/{intentId}/confirm` → the updated intent.
 */
export async function confirmPayment(
  client: PaySwapClient,
  intentId: string,
  idempotencyKey?: string,
): Promise<PaySwapPaymentIntent> {
  return client.post<PaySwapPaymentIntent>(
    `/v1/payments/intents/${encodeURIComponent(intentId)}/confirm`,
    {},
    { idempotencyKey },
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// cancelPayment
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cancel a pending payment intent. PaySwap contract:
 * `POST /payments/intents/{intentId}/cancel` with `{ reason? }` → the
 * updated intent (`status='failed'` or `status='cancelled'`).
 *
 * Only intents in `pending` / `requires_action` can be cancelled. Already-
 * captured intents must use {@link refundPayment} instead.
 */
export async function cancelPayment(
  client: PaySwapClient,
  intentId: string,
  reason?: string,
  idempotencyKey?: string,
): Promise<PaySwapPaymentIntent> {
  return client.post<PaySwapPaymentIntent>(
    `/v1/payments/intents/${encodeURIComponent(intentId)}/cancel`,
    reason ? { reason } : {},
    { idempotencyKey },
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// refundPayment
// ─────────────────────────────────────────────────────────────────────────────

export interface RefundPaymentParams {
  intentId: string
  /** Partial refund amount; defaults to the full intent amount if omitted. */
  amount?: number
  reason?: string
  idempotencyKey?: string
}

/**
 * Refund a captured payment intent. PaySwap contract:
 * `POST /payments/intents/{intentId}/refund` with `{ amount?, reason? }` →
 * `{ refundId, intentId, amount, currency, status }`.
 *
 * Refunds are async — the returned `status` is usually `'pending'`; PaySwap
 * delivers a `refund.completed` / `refund.failed` webhook when settlement
 * finishes. Partial refunds are supported (pass `amount` < intent amount).
 */
export async function refundPayment(
  client: PaySwapClient,
  params: RefundPaymentParams,
): Promise<PaySwapRefund> {
  const body: Record<string, unknown> = {}
  if (params.amount !== undefined) body.amount = params.amount
  if (params.reason) body.reason = params.reason
  return client.post<PaySwapRefund>(
    `/v1/payments/intents/${encodeURIComponent(params.intentId)}/refund`,
    body,
    { idempotencyKey: params.idempotencyKey },
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// getPaymentStatus (lightweight)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Lightweight status check — cheaper than {@link getPaymentIntent} when the
 * caller only needs `status` + `txHash`. PaySwap contract:
 * `GET /payments/intents/{intentId}/status` → `{ status, txHash? }`.
 *
 * Used by the polling worker (high frequency — minimises bandwidth).
 */
export async function getPaymentStatus(
  client: PaySwapClient,
  intentId: string,
): Promise<PaySwapPaymentStatus> {
  return client.get<PaySwapPaymentStatus>(
    `/v1/payments/intents/${encodeURIComponent(intentId)}/status`,
  )
}
