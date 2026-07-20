/**
 * PaySwapClient — the core HTTP client for the PaySwap REST API.
 *
 * PaySwap is an EXTERNAL payment processor (Stripe-for-blockchain): it owns
 * the wallets, keys, signing, minting and burning on its abstracted chain
 * (Stellar by default). Coterie's app NEVER touches private keys, NEVER signs
 * blockchain transactions, NEVER mints/burns tokens directly — it only:
 *
 *   1. Creates payment intents (PaySwap charges fiat and mints as a side
 *      effect, delivering `payment.completed` via webhook).
 *   2. Creates withdrawal requests (PaySwap burns + pays out, delivering
 *      `withdrawal.completed` / `withdrawal.failed` via webhook).
 *   3. Transfers between PaySwap wallets.
 *   4. Reads balances / transactions for reconciliation and display.
 *
 * Behaviour of {@link PaySwapClient.request}:
 *  - Auth headers via {@link buildHeaders} (Authorization, Content-Type,
 *    X-PaySwap-Environment, X-PaySwap-Timestamp, X-PaySwap-Signature,
 *    Idempotency-Key).
 *  - 30s timeout per attempt via `AbortController` (configurable via
 *    `RequestOptions.timeoutMs`).
 *  - Retries on 5xx + 429 + network errors (max 3 attempts, exponential
 *    backoff 1s/2s/4s + up to 250ms jitter).
 *  - Idempotency key passed through; auto-generated for POST if absent.
 *  - Structured logging per request (method, path, status, durationMs,
 *    requestId, idempotencyKey).
 *  - OpenTelemetry span per request (via `withSpan` from `@/lib/observability/otel`).
 *  - Throws typed errors from `errors.ts` based on response status.
 *
 * Configuration comes from env:
 *   - `PAYSWAP_API_URL`        — base URL (e.g. `https://api.payswap.io`)
 *   - `PAYSWAP_API_KEY`        — bearer token
 *   - `PAYSWAP_API_SECRET`     — HMAC secret for request signing (optional
 *                                 in sandbox; REQUIRED in production).
 *   - `PAYSWAP_ENVIRONMENT`    — `sandbox` | `production`
 *   - `PAYSWAP_WEBHOOK_SECRET` — HMAC secret for webhook verification.
 *
 * No axios dependency — uses the Node 20+ built-in `fetch`.
 *
 * Server-only. MUST NOT run in the Edge runtime (uses `crypto` + `fetch`
 * with `AbortController`).
 */

import { randomUUID } from 'crypto'
import { buildHeaders, generateIdempotencyKey } from './authentication'
import {
  PaySwapApiError,
  PaySwapAuthenticationError,
  PaySwapNotFoundError,
  PaySwapRateLimitError,
  PaySwapServerError,
  PaySwapTimeoutError,
  PaySwapValidationError,
  PaySwapNotConfiguredError,
} from './errors'
import type {
  PaySwapConfig,
  PaySwapWallet,
  PaySwapWalletBalance,
  PaySwapPaymentIntent,
  PaySwapPaymentStatus,
  PaySwapPaymentSession,
  PaySwapRefund,
  PaySwapTransaction,
  PaySwapTransactionList,
  PaySwapTransfer,
  PaySwapTransferList,
  PaymentMethod,
  MobileMoneyProvider,
  CreateDepositIntentPayload,
  CreateWithdrawalPayload,
  CreateTransferPayload,
  CreatePaymentSessionPayload,
  // Back-compat type aliases
  PaySwapWalletResult,
  PaySwapWalletDetail,
  PaySwapBalanceResult,
  PaySwapDepositIntentResult,
  PaySwapDepositIntentDetail,
  PaySwapConfirmDepositResult,
  PaySwapWithdrawalResponse,
  PaySwapTransferResult,
  PaySwapTransactionHistoryResult,
  PaySwapPaymentSessionResult,
} from './types'

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAX_ATTEMPTS = 3
const DEFAULT_BACKOFF_BASE_MS = 1_000
const MAX_JITTER_MS = 250

// ─────────────────────────────────────────────────────────────────────────────
// RequestOptions
// ─────────────────────────────────────────────────────────────────────────────

export interface RequestOptions {
  /** Idempotency key (auto-generated for POST if absent). */
  idempotencyKey?: string
  /** Extra headers to merge into the canonical set (overrides on conflict). */
  headers?: Record<string, string>
  /** Per-request timeout override (ms). */
  timeoutMs?: number
  /** Skip retries — use for health checks / probes. */
  noRetry?: boolean
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

function safeJson(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return { _raw: text }
  }
}

function withJitter(ms: number): number {
  return ms + Math.floor(Math.random() * MAX_JITTER_MS)
}

/**
 * Lazy OpenTelemetry span wrapper. Falls back to a direct call if the OTel
 * module is unavailable (it shouldn't be — `@/lib/observability/otel` is
 * always present in this project — but the dynamic import keeps the SDK
 * importable from test harnesses that mock out observability).
 */
async function maybeWithSpan<T>(
  name: string,
  fn: () => Promise<T>,
  attrs?: Record<string, string | number | boolean>,
): Promise<T> {
  try {
    const mod = await import('@/lib/observability/otel')
    if (typeof mod.withSpan === 'function') {
      return mod.withSpan(name, fn, attrs)
    }
  } catch {
    // OTel unavailable — fall through.
  }
  return fn()
}

function extractRetryAfter(res: Response): number | undefined {
  const ra = res.headers.get('retry-after')
  if (!ra) return undefined
  const n = parseInt(ra, 10)
  if (Number.isFinite(n) && n >= 0) return n
  // HTTP-date form — best-effort, ignore if unparseable.
  const ms = Date.parse(ra)
  if (Number.isFinite(ms)) return Math.max(0, Math.round((ms - Date.now()) / 1000))
  return undefined
}

/**
 * Translate a non-2xx HTTP response into the appropriate typed error. The
 * caller is responsible for catching `PaySwapApiError` subclasses and
 * deciding whether to retry (only 5xx + 429 are retryable — see
 * `isRetryableStatus`).
 */
function buildErrorFromResponse(
  method: string,
  path: string,
  status: number,
  body: unknown,
  requestId: string,
): PaySwapApiError {
  const code =
    body && typeof body === 'object' && 'code' in body
      ? String((body as { code: unknown }).code) || 'PAYSWAP_API_ERROR'
      : 'PAYSWAP_API_ERROR'
  const message =
    body && typeof body === 'object' && 'message' in body
      ? String((body as { message: unknown }).message)
      : `PaySwap API error ${status} on ${method} ${path}`

  if (status === 401 || status === 403) {
    return new PaySwapAuthenticationError(message, {
      statusCode: status,
      code,
      details: body,
      requestId,
    })
  }
  if (status === 400 || status === 422) {
    return new PaySwapValidationError(message, {
      statusCode: status,
      code,
      details: body,
      requestId,
    })
  }
  if (status === 404) {
    return new PaySwapNotFoundError(message, {
      statusCode: status,
      code,
      details: body,
      requestId,
    })
  }
  if (status === 429) {
    return new PaySwapRateLimitError(message, {
      statusCode: 429,
      code,
      details: body,
      requestId,
    })
  }
  if (status >= 500) {
    return new PaySwapServerError(message, {
      statusCode: status,
      code,
      details: body,
      requestId,
    })
  }
  // Fallback — any other 4xx is a generic API error (not retryable).
  return new PaySwapApiError(message, {
    statusCode: status,
    code,
    details: body,
    requestId,
  })
}

function isRetryableStatus(status: number): boolean {
  return status >= 500 || status === 429 || status === 408
}

// ─────────────────────────────────────────────────────────────────────────────
// Config helpers (back-compat — keep the old readPaySwapConfig + isPaySwapConfigured)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Read PaySwap config from env. Throws {@link PaySwapNotConfiguredError} if
 * the API key or URL is missing — the registry catches this and falls back
 * to the mock provider so dev environments without PaySwap credentials still
 * boot cleanly.
 *
 * `PAYSWAP_API_SECRET` is OPTIONAL — when missing, the client skips request
 * signing (dev mode). Production deployments MUST set it (the
 * `PaySwapProductionProvider` warns if it's missing).
 */
export function readPaySwapConfig(): PaySwapConfig {
  const apiKey = (process.env.PAYSWAP_API_KEY ?? '').trim()
  const apiUrl = (process.env.PAYSWAP_API_URL ?? '').trim()
  if (!apiKey || !apiUrl) {
    throw new PaySwapNotConfiguredError()
  }
  const envRaw = (process.env.PAYSWAP_ENVIRONMENT ?? 'sandbox').trim().toLowerCase()
  const environment = envRaw === 'production' ? 'production' : 'sandbox'
  return {
    apiUrl: apiUrl.replace(/\/$/, ''),
    apiKey,
    apiSecret: (process.env.PAYSWAP_API_SECRET ?? '').trim() || undefined,
    environment,
    webhookSecret: (process.env.PAYSWAP_WEBHOOK_SECRET ?? '').trim(),
    timeoutMs: DEFAULT_TIMEOUT_MS,
    maxAttempts: DEFAULT_MAX_ATTEMPTS,
    backoffBaseMs: DEFAULT_BACKOFF_BASE_MS,
  }
}

/**
 * Best-effort config probe — returns `true` if PaySwap env is present.
 * Used by the registry to decide whether to register the provider, without
 * constructing a client eagerly.
 */
export function isPaySwapConfigured(): boolean {
  try {
    readPaySwapConfig()
    return true
  } catch {
    return false
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PaySwapClient
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Low-level PaySwap REST client. One instance per process is fine — the
 * {@link createPaySwapClient} factory reads env fresh on each call so config
 * changes don't require a restart in dev.
 */
export class PaySwapClient {
  private readonly config: PaySwapConfig

  constructor(config: PaySwapConfig) {
    this.config = config
  }

  /** Expose the resolved environment (`sandbox` | `production`) for logging. */
  get environment(): 'sandbox' | 'production' {
    return this.config.environment
  }

  /** Read-only accessor for the resolved config (shallow copy). */
  getConfig(): PaySwapConfig {
    return { ...this.config }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Low-level request
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Core HTTP helper. Every other method delegates here so timeout / retry /
   * logging / auth headers are uniform.
   */
  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    opts?: RequestOptions,
  ): Promise<T> {
    const url = `${this.config.apiUrl}${path}`
    const bodyText =
      body !== undefined && body !== null ? JSON.stringify(body) : ''
    // Auto-stamp POST / PATCH / PUT with an idempotency key if absent —
    // makes retries safe (PaySwap dedups on Idempotency-Key).
    const idempotencyKey =
      opts?.idempotencyKey ??
      (method.toUpperCase() === 'POST' ||
      method.toUpperCase() === 'PATCH' ||
      method.toUpperCase() === 'PUT'
        ? generateIdempotencyKey()
        : undefined)

    const { headers: baseHeaders, requestId } = buildHeaders(
      this.config,
      method.toUpperCase(),
      path,
      bodyText,
      { idempotencyKey, requestId: randomUUID() },
    )
    const headers: Record<string, string> = {
      ...baseHeaders,
      ...(opts?.headers ?? {}),
    }
    // `body` must be undefined (not empty string) for GET requests so fetch
    // doesn't send a Content-Length: 0 body that some servers reject.
    const fetchBody = bodyText || undefined

    const maxAttempts =
      opts?.noRetry === true ? 1 : this.config.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
    const baseBackoff = this.config.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS
    const timeoutMs = opts?.timeoutMs ?? this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS

    return maybeWithSpan(
      `payswap.${method.toLowerCase()}`,
      async () => {
        let lastError: unknown = null

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), timeoutMs)
          const started = Date.now()
          try {
            const res = await fetch(url, {
              method,
              headers,
              body: fetchBody,
              signal: controller.signal,
            })
            const durationMs = Date.now() - started
            clearTimeout(timer)
            const text = await res.text()
            const parsed = safeJson(text)

            console.log(
              `[PaySwap] ${method} ${path} ${res.status} ${durationMs}ms reqId=${requestId}` +
                (idempotencyKey ? ` idem=${idempotencyKey}` : '') +
                (attempt > 0 ? ` attempt=${attempt + 1}` : ''),
            )

            if (!res.ok) {
              const retryable = isRetryableStatus(res.status)
              if (retryable && attempt < maxAttempts - 1) {
                lastError = buildErrorFromResponse(
                  method,
                  path,
                  res.status,
                  parsed,
                  requestId,
                )
                // 429 → honour Retry-After if present.
                let delay: number
                if (
                  res.status === 429 &&
                  lastError instanceof PaySwapRateLimitError &&
                  lastError.retryAfter !== null
                ) {
                  delay = lastError.retryAfter * 1000
                } else {
                  delay = withJitter(baseBackoff * 2 ** attempt)
                }
                await sleep(delay)
                continue
              }
              throw buildErrorFromResponse(
                method,
                path,
                res.status,
                parsed,
                requestId,
              )
            }
            return parsed as T
          } catch (err) {
            clearTimeout(timer)
            // Typed PaySwap errors thrown above — check retryability.
            if (err instanceof PaySwapApiError) {
              const status = err.statusCode
              const retryable = isRetryableStatus(status)
              if (retryable && attempt < maxAttempts - 1) {
                lastError = err
                let delay: number
                if (
                  err instanceof PaySwapRateLimitError &&
                  err.retryAfter !== null
                ) {
                  delay = err.retryAfter * 1000
                } else {
                  delay = withJitter(baseBackoff * 2 ** attempt)
                }
                await sleep(delay)
                continue
              }
              throw err
            }
            // AbortError → timeout.
            if (err instanceof Error && err.name === 'AbortError') {
              lastError = new PaySwapTimeoutError(
                `PaySwap request timed out after ${timeoutMs}ms on ${method} ${path}`,
                { requestId, details: { method, path, timeoutMs } },
              )
              if (attempt < maxAttempts - 1) {
                await sleep(withJitter(baseBackoff * 2 ** attempt))
                continue
              }
              throw lastError
            }
            // Network / DNS / connection errors → retryable.
            lastError = err
            console.warn(
              `[PaySwap] ${method} ${path} network error reqId=${requestId}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            )
            if (attempt < maxAttempts - 1) {
              await sleep(withJitter(baseBackoff * 2 ** attempt))
              continue
            }
            throw new PaySwapApiError(
              `PaySwap request failed on ${method} ${path}: ${
                err instanceof Error ? err.message : String(err)
              }`,
              {
                statusCode: 0,
                code: 'PAYSWAP_NETWORK_ERROR',
                details: {
                  originalError:
                    err instanceof Error ? err.message : String(err),
                  url,
                  method,
                },
                requestId,
              },
            )
          }
        }

        // Should be unreachable — the loop either returns or throws.
        throw new PaySwapApiError(
          `PaySwap request exhausted retries on ${method} ${path}`,
          {
            statusCode: 0,
            code: 'PAYSWAP_RETRY_EXHAUSTED',
            details: {
              lastError:
                lastError instanceof Error ? lastError.message : String(lastError),
            },
            requestId,
          },
        )
      },
      {
        'payswap.method': method,
        'payswap.path': path,
        'payswap.environment': this.config.environment,
      },
    )
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Convenience verbs
  // ─────────────────────────────────────────────────────────────────────────

  async get<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>('GET', path, undefined, opts)
  }

  async post<T>(
    path: string,
    body?: unknown,
    opts?: RequestOptions,
  ): Promise<T> {
    return this.request<T>('POST', path, body, opts)
  }

  async patch<T>(
    path: string,
    body?: unknown,
    opts?: RequestOptions,
  ): Promise<T> {
    return this.request<T>('PATCH', path, body, opts)
  }

  async delete<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>('DELETE', path, undefined, opts)
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Health check
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Ping PaySwap's `/health` endpoint. Returns `{ ok, latencyMs }`.
   * Used by the admin operations dashboard + readiness probes.
   *
   * Skips retries (a single attempt) so the probe fails fast when PaySwap is
   * down. The `/health` endpoint is unauthenticated (no API key needed) so
   * this works even if `apiKey` is misconfigured.
   */
  async healthCheck(): Promise<{ ok: boolean; latencyMs: number }> {
    const started = Date.now()
    try {
      const res = await fetch(`${this.config.apiUrl}/health`, {
        method: 'GET',
        signal: (() => {
          const c = new AbortController()
          setTimeout(() => c.abort(), 5_000)
          return c.signal
        })(),
      })
      const latencyMs = Date.now() - started
      return { ok: res.ok, latencyMs }
    } catch {
      return { ok: false, latencyMs: Date.now() - started }
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Back-compat method shims (kept so the existing wallet-provider.ts,
  // provider.ts, reconciliation.ts and payment-webhook-worker.ts keep working
  // unchanged. New code SHOULD use the standalone modules — `wallets.ts`,
  // `payments.ts`, `transfers.ts` — instead of these methods.)
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * @deprecated use `wallets.createWallet(client, userId, currency, idem?)`.
   */
  async createCustomerWallet(
    userId: string,
    currency: string,
    idempotencyKey?: string,
  ): Promise<PaySwapWalletResult> {
    const res = await this.post<PaySwapWallet>(
      '/v1/wallets',
      { userId, currency },
      { idempotencyKey },
    )
    return {
      walletId: res.walletId,
      address: res.address,
      network: res.network,
      currency: res.currency,
      status: res.status,
    }
  }

  /**
   * @deprecated use `wallets.getWallet(client, walletId)`.
   */
  async getWallet(walletId: string): Promise<PaySwapWalletDetail> {
    const res = await this.get<PaySwapWallet>(
      `/v1/wallets/${encodeURIComponent(walletId)}`,
    )
    return {
      walletId: res.walletId,
      address: res.address,
      network: res.network,
      balance: res.balance,
      currency: res.currency,
      status: res.status,
    }
  }

  /**
   * @deprecated use `wallets.getBalance(client, walletId)`.
   */
  async getBalance(walletId: string): Promise<PaySwapBalanceResult> {
    return this.get<PaySwapWalletBalance>(
      `/v1/wallets/${encodeURIComponent(walletId)}/balance`,
    )
  }

  /**
   * @deprecated use `payments.createPaymentIntent(client, params)`.
   *
   * Legacy deposit-intent create — accepts the old payload shape and adapts
   * it to the new `/payments/intents` endpoint. The `fiatMethod` string is
   * mapped to a {@link PaymentMethod} (anything that isn't recognised
   * becomes `CARD` — PaySwap's default).
   */
  async createDepositIntent(
    payload: CreateDepositIntentPayload,
    idempotencyKey?: string,
  ): Promise<PaySwapDepositIntentResult> {
    const method = mapFiatMethod(payload.fiatMethod)
    const res = await this.post<PaySwapPaymentIntent>(
      '/v1/payments/intents',
      {
        walletId: payload.walletId,
        amount: payload.fiatAmount,
        currency: payload.fiatCurrency,
        method,
        ...(payload.returnUrl ? { returnUrl: payload.returnUrl } : {}),
      },
      { idempotencyKey },
    )
    return {
      intentId: res.intentId,
      status: normalizeIntentStatus(res.status),
      hostedUrl: res.hostedUrl,
      clientSecret: res.clientSecret,
    }
  }

  /**
   * @deprecated use `payments.getPaymentIntent(client, intentId)`.
   */
  async getDepositIntent(
    intentId: string,
  ): Promise<PaySwapDepositIntentDetail> {
    const res = await this.get<PaySwapPaymentIntent>(
      `/v1/payments/intents/${encodeURIComponent(intentId)}`,
    )
    return {
      intentId: res.intentId,
      status: normalizeIntentStatus(res.status),
      amount: res.amount,
      currency: res.currency,
      ...(res.metadata && typeof res.metadata === 'object' && 'txHash' in res.metadata
        ? { txHash: String((res.metadata as { txHash: unknown }).txHash) }
        : {}),
    }
  }

  /**
   * @deprecated use `payments.confirmPayment(client, intentId, idem?)`.
   */
  async confirmDeposit(
    intentId: string,
    idempotencyKey?: string,
  ): Promise<PaySwapConfirmDepositResult> {
    const res = await this.post<PaySwapPaymentIntent>(
      `/v1/payments/intents/${encodeURIComponent(intentId)}/confirm`,
      {},
      { idempotencyKey },
    )
    return {
      status:
        res.status === 'succeeded'
          ? 'succeeded'
          : res.status === 'failed'
            ? 'failed'
            : 'pending',
      ...(res.metadata && typeof res.metadata === 'object' && 'txHash' in res.metadata
        ? { txHash: String((res.metadata as { txHash: unknown }).txHash) }
        : {}),
    }
  }

  /**
   * @deprecated use `payments.getPaymentStatus(client, intentId)`.
   */
  async getPaymentStatus(intentId: string): Promise<PaySwapPaymentStatus> {
    return this.get<PaySwapPaymentStatus>(
      `/v1/payments/intents/${encodeURIComponent(intentId)}/status`,
    )
  }

  /**
   * @deprecated — kept for the existing `wallet-provider.ts` until it migrates
   * to the new `payments.createPaymentIntent` (withdrawal variant). Calls
   * PaySwap's legacy `POST /v1/withdrawals` endpoint.
   */
  async createWithdrawalRequest(
    payload: CreateWithdrawalPayload,
    idempotencyKey?: string,
  ): Promise<PaySwapWithdrawalResponse> {
    return this.post<PaySwapWithdrawalResponse>(
      '/v1/withdrawals',
      payload,
      { idempotencyKey },
    )
  }

  /**
   * @deprecated use `transfers.createTransfer(client, params)`.
   */
  async transfer(
    payload: CreateTransferPayload,
    idempotencyKey?: string,
  ): Promise<PaySwapTransferResult> {
    const res = await this.post<PaySwapTransfer>(
      '/v1/transfers',
      {
        fromWalletId: payload.fromWalletId,
        toWalletId: payload.toWalletId,
        amount: payload.amount,
        currency: payload.currency,
        ...(payload.memo ? { memo: payload.memo } : {}),
      },
      { idempotencyKey },
    )
    return {
      transferId: res.transferId,
      txHash: res.txHash,
      status: res.status,
    }
  }

  /**
   * Fetch a single provider transaction by hash. PaySwap contract:
   * `GET /v1/transactions/{txHash}`.
   */
  async getTransaction(txHash: string): Promise<PaySwapTransaction> {
    return this.get<PaySwapTransaction>(
      `/v1/transactions/${encodeURIComponent(txHash)}`,
    )
  }

  /**
   * @deprecated use `wallets.getWalletTransactions(client, walletId, opts?)`.
   */
  async getTransactionHistory(
    walletId: string,
    opts?: { limit?: number; cursor?: string },
  ): Promise<PaySwapTransactionHistoryResult> {
    const qs = new URLSearchParams()
    if (opts?.limit) qs.set('limit', String(opts.limit))
    if (opts?.cursor) qs.set('cursor', opts.cursor)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return this.get<PaySwapTransactionList>(
      `/v1/wallets/${encodeURIComponent(walletId)}/transactions${suffix}`,
    )
  }

  /**
   * Create a hosted payment session (Stripe Checkout-style). PaySwap contract:
   * `POST /v1/payment_sessions` → `{ sessionId, url, status }`.
   */
  async createPaymentSession(
    payload: CreatePaymentSessionPayload,
    idempotencyKey?: string,
  ): Promise<PaySwapPaymentSessionResult> {
    return this.post<PaySwapPaymentSession>(
      '/v1/payment_sessions',
      payload,
      { idempotencyKey },
    )
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers for the back-compat shims
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Map the app's loose `FiatMethod` string to a canonical PaySwap
 * {@link PaymentMethod}. Unrecognised values default to `CARD` (PaySwap's
 * most common rail).
 */
function mapFiatMethod(fiatMethod: string): PaymentMethod {
  const m = (fiatMethod ?? '').trim().toLowerCase()
  if (m === 'card' || m === 'stripe') return 'CARD'
  if (m === 'bank' || m === 'bank_transfer') return 'BANK_TRANSFER'
  if (m === 'momo' || m === 'mobile_money' || m === 'mobile-money') {
    return 'MOBILE_MONEY'
  }
  if (m === 'payswap' || m === 'payswap_wallet') return 'PAYSWAP_WALLET'
  return 'CARD'
}

/**
 * Normalise the canonical PaySwap intent status (which includes
 * `'processing'`) down to the legacy 4-value union the old
 * `PaySwapDepositIntentResult` declared. `'processing'` maps to `'pending'`
 * (the old code treated anything-not-succeeded-or-failed as pending).
 */
function normalizeIntentStatus(
  status: PaySwapPaymentIntent['status'],
): 'pending' | 'requires_action' | 'succeeded' | 'failed' {
  if (status === 'succeeded') return 'succeeded'
  if (status === 'failed') return 'failed'
  if (status === 'requires_action') return 'requires_action'
  return 'pending'
}

// ─────────────────────────────────────────────────────────────────────────────
// Factory
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build a {@link PaySwapClient}. Reads env vars fresh on every call so
 * config changes don't require a restart in dev. Throws
 * {@link PaySwapNotConfiguredError} if `PAYSWAP_API_KEY` / `PAYSWAP_API_URL`
 * are missing — the provider registry catches this and falls back to mock.
 */
export function createPaySwapClient(config?: PaySwapConfig): PaySwapClient {
  return new PaySwapClient(config ?? readPaySwapConfig())
}

// Re-export the standalone operation modules so callers can do
// `import { wallets, payments, transfers } from '@/infrastructure/payments/payswap'`
// if they prefer the namespace style. (The barrel also re-exports these.)
export * as walletsApi from './wallets'
export * as paymentsApi from './payments'
export * as transfersApi from './transfers'

// Re-export the types the back-compat shims reference (for the barrel).
export type {
  PaySwapConfig,
  PaySwapWallet,
  PaySwapWalletBalance,
  PaySwapPaymentIntent,
  PaySwapPaymentStatus,
  PaySwapPaymentSession,
  PaySwapRefund,
  PaySwapTransaction,
  PaySwapTransactionList,
  PaySwapTransfer,
  PaySwapTransferList,
  PaymentMethod,
  MobileMoneyProvider,
  CreateDepositIntentPayload,
  CreateWithdrawalPayload,
  CreateTransferPayload,
  CreatePaymentSessionPayload,
  // Back-compat aliases
  PaySwapWalletResult,
  PaySwapWalletDetail,
  PaySwapBalanceResult,
  PaySwapDepositIntentResult,
  PaySwapDepositIntentDetail,
  PaySwapConfirmDepositResult,
  PaySwapWithdrawalResponse,
  PaySwapTransferResult,
  PaySwapTransactionHistoryResult,
  PaySwapPaymentSessionResult,
}
