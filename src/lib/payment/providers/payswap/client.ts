/**
 * PaySwapClient — low-level HTTP client for the PaySwap REST API.
 *
 * PaySwap is an EXTERNAL payment processor (Stripe-for-blockchain): it owns
 * the wallets, keys, signing, minting and burning on its abstracted chain
 * (Stellar by default). Coterie's app NEVER touches private keys, NEVER signs
 * blockchain transactions, NEVER mints/burns tokens directly — it only:
 *
 *   1. Creates deposit intents (PaySwap charges fiat and mints as a side
 *      effect, delivering `deposit.completed` via webhook).
 *   2. Creates withdrawal requests (PaySwap burns + pays out, delivering
 *      `withdrawal.completed` / `withdrawal.failed` via webhook).
 *   3. Transfers between PaySwap wallets.
 *   4. Reads balances / transactions for reconciliation and display.
 *
 * All methods are typed; all failures surface as {@link PaySwapApiError}
 * (with `statusCode`, `code`, `details`, `requestId`). The client retries
 * 5xx responses and network errors up to 3 times with exponential backoff,
 * and enforces a 30s timeout per attempt via `AbortController`.
 *
 * Configuration comes from env:
 *   - `PAYSWAP_API_URL`        — base URL (e.g. `https://api.payswap.io`)
 *   - `PAYSWAP_API_KEY`        — bearer token
 *   - `PAYSWAP_API_SECRET`     — HMAC secret for **request signing** (optional
 *                                 in dev / sandbox; REQUIRED in production).
 *                                 When set, every request carries
 *                                 `X-PaySwap-Timestamp` and
 *                                 `X-PaySwap-Signature` headers.
 *   - `PAYSWAP_ENVIRONMENT`    — `sandbox` | `production`
 *   - `PAYSWAP_WEBHOOK_SECRET` — HMAC secret for webhook verification (used
 *                                 by `webhook-handler.ts`, not this client).
 *
 * No axios dependency — uses the Node 20+ built-in `fetch`.
 */

import { createHmac, randomUUID } from 'crypto'
import { PaySwapApiError, PaySwapNotConfiguredError } from './errors'

// ─────────────────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────────────────

export interface PaySwapConfig {
  apiUrl: string
  apiKey: string
  /** HMAC secret for request signing. Optional in dev; required in production. */
  apiSecret: string
  environment: 'sandbox' | 'production'
  webhookSecret: string
  /** Per-request timeout (ms). */
  timeoutMs: number
  /** Max attempts (including the first). */
  maxAttempts: number
  /** Base delay (ms) for exponential backoff — actual delays are base * 2^attempt. */
  backoffBaseMs: number
}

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
  const environment: 'sandbox' | 'production' =
    envRaw === 'production' ? 'production' : 'sandbox'
  return {
    apiUrl: apiUrl.replace(/\/$/, ''),
    apiKey,
    apiSecret: (process.env.PAYSWAP_API_SECRET ?? '').trim(),
    environment,
    webhookSecret: (process.env.PAYSWAP_WEBHOOK_SECRET ?? '').trim(),
    timeoutMs: 30_000,
    maxAttempts: 3,
    backoffBaseMs: 1_000, // 1s, 2s, 4s
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Typed response shapes (subset of PaySwap's REST contract used by Coterie)
// ─────────────────────────────────────────────────────────────────────────────

export interface PaySwapWalletResult {
  walletId: string
  address: string
  network: string
  currency?: string
  status?: string
}

export interface PaySwapWalletDetail extends PaySwapWalletResult {
  balance: number
  currency: string
  status: string
}

export interface PaySwapBalanceResult {
  balance: number
  currency: string
  lockedBalance: number
}

export interface PaySwapDepositIntentResult {
  intentId: string
  status: 'pending' | 'requires_action' | 'succeeded' | 'failed'
  hostedUrl?: string
  clientSecret?: string
}

export interface PaySwapDepositIntentDetail {
  intentId: string
  status: 'pending' | 'requires_action' | 'succeeded' | 'failed'
  amount: number
  currency: string
  txHash?: string
}

export interface PaySwapConfirmDepositResult {
  status: 'succeeded' | 'failed' | 'pending'
  txHash?: string
}

export interface PaySwapWithdrawalResponse {
  withdrawalId: string
  status: 'pending' | 'succeeded' | 'failed'
}

export interface PaySwapTransferResult {
  transferId: string
  txHash: string
  status: 'confirmed' | 'failed' | 'pending'
}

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

export interface PaySwapTransactionHistoryResult {
  transactions: PaySwapTransaction[]
  nextCursor?: string
}

export interface PaySwapPaymentSessionResult {
  sessionId: string
  url: string
  status: 'open' | 'complete' | 'expired'
}

// ─────────────────────────────────────────────────────────────────────────────
// Request payload shapes
// ─────────────────────────────────────────────────────────────────────────────

export interface CreateDepositIntentPayload {
  walletId: string
  fiatAmount: number
  fiatCurrency: string
  fiatMethod: string
  returnUrl?: string
}

export interface CreateWithdrawalPayload {
  walletId: string
  tokenAmount: number
  fiatCurrency: string
  fiatMethod: string
  payoutDetails: Record<string, unknown>
}

export interface CreateTransferPayload {
  fromWalletId: string
  toWalletId: string
  amount: number
  currency: string
  memo?: string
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

// ─────────────────────────────────────────────────────────────────────────────
// PaySwapClient
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Low-level PaySwap REST client. One instance per process is fine — the
 * {@link createPaySwapClient} factory memoises nothing on purpose (the env
 * is read fresh each call so config changes don't require a restart in dev).
 */
export class PaySwapClient {
  private readonly config: PaySwapConfig

  constructor(config?: PaySwapConfig) {
    this.config = config ?? readPaySwapConfig()
  }

  /** Expose the resolved environment (`sandbox` | `production`) for logging. */
  get environment(): 'sandbox' | 'production' {
    return this.config.environment
  }

  /**
   * Core HTTP helper. Every method delegates here so timeout / retry /
   * logging / auth headers are uniform.
   *
   * Behaviour:
   *  - 30s timeout via `AbortController` (per attempt).
   *  - Retries on 5xx, 429, 408 and network errors up to `maxAttempts` (3)
   *    with exponential backoff (1s, 2s, 4s — base * 2^attempt).
   *  - 4xx (except 429/408) → throws immediately (client error, won't fix itself).
   *  - 429 → retried (PaySwap rate-limit).
   *  - Structured log line per request: `[PaySwap] METHOD path status durMs reqId`.
   *  - `Idempotency-Key` header passed through from the caller.
   *  - Request signing: if `apiSecret` is set, sends `X-PaySwap-Timestamp` and
   *    `X-PaySwap-Signature` (HMAC-SHA256 of `method + path + timestamp + body`).
   *    When `apiSecret` is empty, signing is skipped (dev mode).
   */
  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<T> {
    const url = `${this.config.apiUrl}${path}`
    const requestId = randomUUID()
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.apiKey}`,
      'Content-Type': 'application/json',
      'X-PaySwap-Environment': this.config.environment,
      'X-Request-Id': requestId,
    }
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
    const bodyText =
      body !== undefined && body !== null ? JSON.stringify(body) : ''

    // Request signing — required in production, optional in dev/sandbox.
    if (this.config.apiSecret) {
      const timestamp = Math.floor(Date.now() / 1000).toString()
      const stringToSign = `${method}${path}${timestamp}${bodyText}`
      const signature = createHmac('sha256', this.config.apiSecret)
        .update(stringToSign)
        .digest('hex')
      headers['X-PaySwap-Timestamp'] = timestamp
      headers['X-PaySwap-Signature'] = signature
    }
    // `body` must be undefined (not empty string) for GET requests so fetch
    // doesn't send a Content-Length: 0 body that some servers reject.
    const fetchBody = bodyText || undefined

    let lastError: unknown = null

    for (let attempt = 0; attempt < this.config.maxAttempts; attempt++) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), this.config.timeoutMs)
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
            (attempt > 0 ? ` attempt=${attempt + 1}` : ''),
        )

        if (!res.ok) {
          const retryable =
            res.status >= 500 || res.status === 429 || res.status === 408
          if (retryable && attempt < this.config.maxAttempts - 1) {
            lastError = new PaySwapApiError(
              `PaySwap ${res.status} (retryable) on ${method} ${path}`,
              {
                statusCode: res.status,
                code:
                  (parsed && typeof parsed === 'object' && 'code' in parsed
                    ? String((parsed as { code: unknown }).code)
                    : 'PAYSWAP_API_ERROR') || 'PAYSWAP_API_ERROR',
                details: parsed,
                requestId,
              },
            )
            await sleep(this.config.backoffBaseMs * 2 ** attempt)
            continue
          }
          throw new PaySwapApiError(
            `PaySwap API error ${res.status} on ${method} ${path}`,
            {
              statusCode: res.status,
              code:
                (parsed && typeof parsed === 'object' && 'code' in parsed
                  ? String((parsed as { code: unknown }).code)
                  : 'PAYSWAP_API_ERROR') || 'PAYSWAP_API_ERROR',
              details: parsed,
              requestId,
            },
          )
        }
        return parsed as T
      } catch (err) {
        clearTimeout(timer)
        if (err instanceof PaySwapApiError) {
          // Retryable errors thrown above — keep lastError and continue.
          if (
            err.statusCode >= 500 ||
            err.statusCode === 429 ||
            err.statusCode === 408
          ) {
            lastError = err
            if (attempt < this.config.maxAttempts - 1) {
              await sleep(this.config.backoffBaseMs * 2 ** attempt)
              continue
            }
            throw err
          }
          throw err
        }
        // Network / abort / DNS errors.
        lastError = err
        console.warn(
          `[PaySwap] ${method} ${path} network error reqId=${requestId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        )
        if (attempt < this.config.maxAttempts - 1) {
          await sleep(this.config.backoffBaseMs * 2 ** attempt)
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
              originalError: err instanceof Error ? err.message : String(err),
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
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Wallets
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Create a customer wallet at PaySwap for `userId` + `currency`.
   *
   * PaySwap contract: `POST /v1/wallets` → `{ walletId, address, network }`.
   * The returned `address` is the public deposit address (opaque to the
   * app — chain specifics live entirely at PaySwap).
   */
  async createCustomerWallet(
    userId: string,
    currency: string,
    idempotencyKey?: string,
  ): Promise<PaySwapWalletResult> {
    return this.request<PaySwapWalletResult>(
      'POST',
      '/v1/wallets',
      { userId, currency },
      idempotencyKey,
    )
  }

  /**
   * Fetch a wallet by id. PaySwap contract: `GET /v1/wallets/{walletId}` →
   * `{ walletId, address, network, balance, currency, status }`.
   */
  async getWallet(walletId: string): Promise<PaySwapWalletDetail> {
    return this.request<PaySwapWalletDetail>(
      'GET',
      `/v1/wallets/${encodeURIComponent(walletId)}`,
    )
  }

  /**
   * Live balance read. PaySwap contract: `GET /v1/wallets/{walletId}/balance`
   * → `{ balance, currency, lockedBalance }`. Used by reconciliation.
   */
  async getBalance(walletId: string): Promise<PaySwapBalanceResult> {
    return this.request<PaySwapBalanceResult>(
      'GET',
      `/v1/wallets/${encodeURIComponent(walletId)}/balance`,
    )
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Deposits (fiat in → PaySwap mints twin tokens as a side effect)
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Create a deposit intent. PaySwap charges the fiat amount via its own
   * integrations (Stripe / PayPal / Flutterwave / mobile-money / bank) and
   * mints the 1:1 twin tokens into the wallet on success — the app does NOT
   * call any "mint" endpoint.
   *
   * PaySwap contract: `POST /v1/deposit_intents` →
   * `{ intentId, status, hostedUrl?, clientSecret? }`. If `hostedUrl` is
   * present, the UI should redirect the user there to complete the fiat
   * payment (Stripe-like hosted checkout). If only `clientSecret` is present,
   * the UI embeds PaySwap's drop-in element.
   */
  async createDepositIntent(
    payload: CreateDepositIntentPayload,
    idempotencyKey?: string,
  ): Promise<PaySwapDepositIntentResult> {
    return this.request<PaySwapDepositIntentResult>(
      'POST',
      '/v1/deposit_intents',
      payload,
      idempotencyKey,
    )
  }

  /**
   * Poll a deposit intent's status. PaySwap contract:
   * `GET /v1/deposit_intents/{intentId}` →
   * `{ intentId, status, amount, currency, txHash? }`.
   */
  async getDepositIntent(
    intentId: string,
  ): Promise<PaySwapDepositIntentDetail> {
    return this.request<PaySwapDepositIntentDetail>(
      'GET',
      `/v1/deposit_intents/${encodeURIComponent(intentId)}`,
    )
  }

  /**
   * Confirm a deposit intent (rare — used when PaySwap requires a server-side
   * confirm step, e.g. 3DS). PaySwap contract:
   * `POST /v1/deposit_intents/{intentId}/confirm` → `{ status, txHash? }`.
   */
  async confirmDeposit(
    intentId: string,
    idempotencyKey?: string,
  ): Promise<PaySwapConfirmDepositResult> {
    return this.request<PaySwapConfirmDepositResult>(
      'POST',
      `/v1/deposit_intents/${encodeURIComponent(intentId)}/confirm`,
      {},
      idempotencyKey,
    )
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Withdrawals (twin tokens burned → PaySwap pays out fiat)
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Create a withdrawal request. PaySwap burns the twin tokens from the
   * wallet and initiates the fiat payout to `payoutDetails` — the app does
   * NOT call any "burn" endpoint.
   *
   * PaySwap contract: `POST /v1/withdrawals` → `{ withdrawalId, status }`.
   */
  async createWithdrawalRequest(
    payload: CreateWithdrawalPayload,
    idempotencyKey?: string,
  ): Promise<PaySwapWithdrawalResponse> {
    return this.request<PaySwapWithdrawalResponse>(
      'POST',
      '/v1/withdrawals',
      payload,
      idempotencyKey,
    )
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Transfers (internal wallet-to-wallet twin-token movement)
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Transfer twin tokens between two PaySwap wallets (subscription payments,
   * upkeep splits, escrow releases, fees). PaySwap contract:
   * `POST /v1/transfers` → `{ transferId, txHash, status }`.
   */
  async transfer(
    payload: CreateTransferPayload,
    idempotencyKey?: string,
  ): Promise<PaySwapTransferResult> {
    return this.request<PaySwapTransferResult>(
      'POST',
      '/v1/transfers',
      payload,
      idempotencyKey,
    )
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Transactions (explorer / reconciliation)
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Fetch a single provider transaction by hash. PaySwap contract:
   * `GET /v1/transactions/{txHash}` →
   * `{ hash, status, amount, currency, type, blockTime, from?, to? }`.
   */
  async getTransaction(txHash: string): Promise<PaySwapTransaction> {
    return this.request<PaySwapTransaction>(
      'GET',
      `/v1/transactions/${encodeURIComponent(txHash)}`,
    )
  }

  /**
   * Paginated transaction history for a wallet. PaySwap contract:
   * `GET /v1/wallets/{walletId}/transactions?limit=&cursor=` →
   * `{ transactions: [...], nextCursor? }`.
   */
  async getTransactionHistory(
    walletId: string,
    opts?: { limit?: number; cursor?: string },
  ): Promise<PaySwapTransactionHistoryResult> {
    const qs = new URLSearchParams()
    if (opts?.limit) qs.set('limit', String(opts.limit))
    if (opts?.cursor) qs.set('cursor', opts.cursor)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return this.request<PaySwapTransactionHistoryResult>(
      'GET',
      `/v1/wallets/${encodeURIComponent(walletId)}/transactions${suffix}`,
    )
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Checkout sessions (hosted payment pages for marketplace flows)
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Create a hosted payment session (Stripe Checkout-style). Used for
   * marketplace / partnership payment flows where the user pays via a
   * PaySwap-hosted page. PaySwap contract: `POST /v1/payment_sessions` →
   * `{ sessionId, url, status }`.
   */
  async createPaymentSession(
    payload: CreatePaymentSessionPayload,
    idempotencyKey?: string,
  ): Promise<PaySwapPaymentSessionResult> {
    return this.request<PaySwapPaymentSessionResult>(
      'POST',
      '/v1/payment_sessions',
      payload,
      idempotencyKey,
    )
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Factory
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build a {@link PaySwapClient} from the current env. Throws
 * {@link PaySwapNotConfiguredError} if `PAYSWAP_API_KEY` / `PAYSWAP_API_URL`
 * are missing — the provider registry catches this and falls back to mock.
 */
export function createPaySwapClient(): PaySwapClient {
  return new PaySwapClient(readPaySwapConfig())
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
