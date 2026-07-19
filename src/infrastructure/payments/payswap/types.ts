/**
 * PaySwap REST API types.
 *
 * Canonical type definitions for everything Coterie exchanges with the
 * PaySwap REST API. These live in the infrastructure layer (NOT in
 * `src/lib/payment/`) because they describe an EXTERNAL service contract —
 * the business layer only ever sees the {@link PaymentProvider} abstraction.
 *
 * Server-only. No imports from `@/lib/*` — this module is pure types so it
 * can be imported from any server context (including edge-unfriendly code
 * paths) without dragging in Prisma / Next.js.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Primitives
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fiat funding methods supported by PaySwap. Mirrors the PaySwap REST enum
 * sent on `POST /payments/intents` as `method`. The app translates its own
 * `FiatMethod` string (from the {@link PaymentProvider} interface) into one
 * of these canonical values before calling PaySwap.
 */
export type PaymentMethod =
  | 'CARD'
  | 'BANK_TRANSFER'
  | 'MOBILE_MONEY'
  | 'PAYSWAP_WALLET'

/**
 * Mobile money providers supported by PaySwap's `MOBILE_MONEY` rail. Sent as
 * `mobileMoneyProvider` on `POST /payments/intents` when `method=MOBILE_MONEY`.
 * PaySwap uses these to route the charge to the correct MNO partner.
 */
export type MobileMoneyProvider = 'MTN' | 'VODAFONE' | 'AIRTELTIGO' | 'HUBTEL'

/**
 * PaySwap environment label. Sent as the `X-PaySwap-Environment` header on
 * every request so PaySwap can route to the correct backend (sandbox vs
 * production) even when the API URL is the same.
 */
export type PaySwapEnvironment = 'sandbox' | 'production'

// ─────────────────────────────────────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────────────────────────────────────

/**
 * PaySwap client configuration.
 *
 * Required fields:
 *  - `apiUrl`         — base URL (e.g. `https://api.payswap.io`).
 *  - `apiKey`         — bearer token (sent as `Authorization: Bearer …`).
 *  - `webhookSecret`  — HMAC secret for webhook signature verification.
 *  - `environment`    — `sandbox` | `production` (sent as `X-PaySwap-Environment`).
 *
 * Optional fields:
 *  - `apiSecret`      — HMAC secret for REQUEST signing. Optional in sandbox;
 *    REQUIRED in production (unsigned production requests are rejected with
 *    401). When set, every request carries `X-PaySwap-Timestamp` and
 *    `X-PaySwap-Signature` headers.
 *  - `timeoutMs`      — per-request timeout (default 30 000 ms).
 *  - `maxAttempts`    — total attempts including the first (default 3).
 *  - `backoffBaseMs`  — base delay for exponential backoff (default 1 000 ms;
 *    actual delays are `base * 2^attempt` + jitter).
 */
export interface PaySwapConfig {
  apiUrl: string
  apiKey: string
  /** HMAC secret for request signing. Optional in dev; required in production. */
  apiSecret?: string
  webhookSecret: string
  environment: PaySwapEnvironment
  /** Per-request timeout (ms). */
  timeoutMs?: number
  /** Max attempts (including the first). */
  maxAttempts?: number
  /** Base delay (ms) for exponential backoff. */
  backoffBaseMs?: number
}

// ─────────────────────────────────────────────────────────────────────────────
// REST response shapes
// ─────────────────────────────────────────────────────────────────────────────

/** `GET /wallets/{walletId}` + `POST /wallets` response. */
export interface PaySwapWallet {
  walletId: string
  address: string
  network: string
  status: string
  balance: number
  currency: string
  lockedBalance: number
}

/** `GET /wallets/{walletId}/balance` response. */
export interface PaySwapWalletBalance {
  balance: number
  currency: string
  lockedBalance: number
}

/** `POST /payments/intents` + `GET /payments/intents/{intentId}` response. */
export interface PaySwapPaymentIntent {
  intentId: string
  status:
    | 'pending'
    | 'requires_action'
    | 'processing'
    | 'succeeded'
    | 'failed'
  amount: number
  currency: string
  method: PaymentMethod
  /** Hosted checkout URL — UI redirects here if present (Stripe-style). */
  hostedUrl?: string
  /** Drop-in element client secret — UI embeds PaySwap's element if present. */
  clientSecret?: string
  /** Arbitrary metadata echoed back from the create call. */
  metadata?: Record<string, unknown>
}

/** `POST /payments/intents/{intentId}/refund` response. */
export interface PaySwapRefund {
  refundId: string
  intentId: string
  amount: number
  currency: string
  status: 'pending' | 'succeeded' | 'failed'
}

/** `POST /transfers` + `GET /transfers/{transferId}` response. */
export interface PaySwapTransfer {
  transferId: string
  txHash: string
  status: 'pending' | 'confirmed' | 'failed'
  amount: number
  currency: string
  from: string
  to: string
}

/** `GET /transactions/{txHash}` response. */
export interface PaySwapTransaction {
  hash: string
  status: 'confirmed' | 'failed' | 'pending'
  amount: number
  currency: string
  type: string
  blockTime: number
  from?: string
  to?: string
}

/** `GET /wallets/{walletId}/transactions` list item shape. */
export type PaySwapWalletTransaction = PaySwapTransaction

/** `GET /wallets/{walletId}/transactions` paginated response. */
export interface PaySwapTransactionList {
  transactions: PaySwapTransaction[]
  nextCursor?: string
}

/** `GET /transfers?walletId=…` paginated response. */
export interface PaySwapTransferList {
  transfers: PaySwapTransfer[]
  nextCursor?: string
}

/** `POST /payment_sessions` response (hosted checkout session). */
export interface PaySwapPaymentSession {
  sessionId: string
  url: string
  status: 'open' | 'complete' | 'expired'
}

/** `GET /payments/intents/{intentId}/status` lightweight response. */
export interface PaySwapPaymentStatus {
  status: PaySwapPaymentIntent['status']
  txHash?: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Request payload shapes
// ─────────────────────────────────────────────────────────────────────────────

export interface CreateWalletPayload {
  userId: string
  currency: string
}

export interface CreatePaymentIntentPayload {
  walletId: string
  amount: number
  currency: string
  method: PaymentMethod
  mobileMoneyProvider?: MobileMoneyProvider
  returnUrl?: string
  metadata?: Record<string, unknown>
}

export interface CreateTransferPayload {
  fromWalletId: string
  toWalletId: string
  amount: number
  currency: string
  memo?: string
}

export interface CreateWithdrawalPayload {
  walletId: string
  tokenAmount: number
  fiatCurrency: string
  fiatMethod: string
  payoutDetails: Record<string, unknown>
}

export interface CreatePaymentSessionPayload {
  amount: number
  currency: string
  method: string
  successUrl: string
  cancelUrl: string
  metadata?: Record<string, unknown>
}

// ─────────────────────────────────────────────────────────────────────────────
// Webhook envelope
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `data` block of a PaySwap webhook event. Every field is optional — the
 * dispatcher branches on `event.type` to decide which fields to read.
 */
export interface PaySwapWebhookData {
  walletId?: string
  intentId?: string
  transferId?: string
  /** PaySwap's withdrawal id (alternate key for withdrawal events). */
  withdrawalId?: string
  txHash?: string
  amount?: number
  currency?: string
  status?: string
  /** Human-readable failure reason ( echoed into `failureReason` on intent). */
  failureReason?: string
  [k: string]: unknown
}

/** Canonical PaySwap webhook event envelope. */
export interface PaySwapWebhookEvent {
  /** PaySwap's event id (== `WebhookEvent.externalId`). */
  id: string
  /** Event type, e.g. `payment.completed`, `withdrawal.failed`. */
  type: string
  /** ISO 8601 timestamp the event was created at PaySwap. */
  createdAt: string
  /** Type-specific payload. */
  data: PaySwapWebhookData
}

/** Result of `parseWebhook`. */
export interface ParseWebhookResult {
  verified: boolean
  event?: PaySwapWebhookEvent
  error?: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Error envelope
// ─────────────────────────────────────────────────────────────────────────────

/** Shape of a PaySwap API error response body (best-effort parse). */
export interface PaySwapApiErrorBody {
  code: string
  message: string
  statusCode: number
  details?: unknown
  requestId?: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Back-compat aliases (kept so the old `src/lib/payment/providers/payswap/client.ts`
// can re-export the new types without renaming. New code SHOULD use the
// canonical names above; these aliases exist purely to avoid breaking the
// existing public surface of the payswap provider barrel.)
// ─────────────────────────────────────────────────────────────────────────────

/** @deprecated use {@link PaySwapWallet}. */
export type PaySwapWalletResult = Pick<
  PaySwapWallet,
  'walletId' | 'address' | 'network'
> & {
  /** Older wallets may not return currency/status. */
  currency?: string
  status?: string
}

/** @deprecated use {@link PaySwapWallet}. */
export type PaySwapWalletDetail = PaySwapWalletResult & {
  balance: number
  currency: string
  status: string
}

/** @deprecated use {@link PaySwapWalletBalance}. */
export type PaySwapBalanceResult = PaySwapWalletBalance

/** @deprecated use {@link PaySwapPaymentIntent}. */
export type PaySwapDepositIntentResult = Pick<
  PaySwapPaymentIntent,
  'intentId' | 'hostedUrl' | 'clientSecret'
> & {
  status: 'pending' | 'requires_action' | 'succeeded' | 'failed'
}

/** @deprecated use {@link PaySwapPaymentIntent}. */
export type PaySwapDepositIntentDetail = Pick<
  PaySwapPaymentIntent,
  'intentId' | 'amount' | 'currency'
> & {
  status: 'pending' | 'requires_action' | 'succeeded' | 'failed'
  txHash?: string
}

/** @deprecated use {@link PaySwapPaymentStatus}. */
export type PaySwapConfirmDepositResult = {
  status: 'succeeded' | 'failed' | 'pending'
  txHash?: string
}

/** @deprecated use {@link PaySwapPaymentIntent} (withdrawal variant). */
export type PaySwapWithdrawalResponse = {
  withdrawalId: string
  status: 'pending' | 'succeeded' | 'failed'
}

/** @deprecated use {@link PaySwapTransfer}. */
export type PaySwapTransferResult = Pick<
  PaySwapTransfer,
  'transferId' | 'txHash' | 'status'
>

/** @deprecated use {@link PaySwapTransactionList}. */
export type PaySwapTransactionHistoryResult = PaySwapTransactionList

/** @deprecated use {@link PaySwapPaymentSession}. */
export type PaySwapPaymentSessionResult = PaySwapPaymentSession

/** @deprecated use {@link CreatePaymentIntentPayload} (deposit variant). */
export type CreateDepositIntentPayload = {
  walletId: string
  fiatAmount: number
  fiatCurrency: string
  fiatMethod: string
  returnUrl?: string
}
