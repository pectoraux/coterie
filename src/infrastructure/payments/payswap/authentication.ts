/**
 * PaySwap request authentication.
 *
 * Two signing schemes are involved in PaySwap's REST API:
 *
 *  1. **Request signing** (this module) — every outbound request to PaySwap's
 *     REST API is HMAC-SHA256 signed with `PAYSWAP_API_SECRET`. The signature
 *     covers `method + path + timestamp + body` and is sent in the
 *     `X-PaySwap-Signature` header (alongside `X-PaySwap-Timestamp`). This
 *     authenticates the request to PaySwap AND prevents replay (PaySwap
 *     rejects timestamps older than 5 minutes).
 *
 *  2. **Webhook verification** (in `webhooks.ts`) — PaySwap signs the RAW
 *     webhook body with `PAYSWAP_WEBHOOK_SECRET`. The signature covers
 *     `timestamp + rawBody` and is sent in the `X-PaySwap-Signature` header
 *     (with the timestamp in `X-PaySwap-Timestamp`). Verified with
 *     `timingSafeEqual` to prevent timing oracles.
 *
 * Server-only. Uses Node's `crypto` module — must NOT run in the Edge runtime.
 */

import { createHmac, randomUUID } from 'crypto'
import type { PaySwapConfig } from './types'

// ─────────────────────────────────────────────────────────────────────────────
// Request signing
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compute the HMAC-SHA256 signature for an outbound PaySwap REST request.
 *
 * The string-to-sign is the concatenation of:
 *   - HTTP method (uppercase, e.g. `POST`)
 *   - Request path (e.g. `/v1/wallets` — no query string, no host)
 *   - Unix timestamp (seconds, as a string)
 *   - Raw request body (empty string for GET / DELETE)
 *
 * The signature is the hex digest of `HMAC-SHA256(stringToSign, apiSecret)`.
 *
 * NOTE: this is the REQUEST signing scheme (authenticates the app to PaySwap).
 * Webhook verification uses a DIFFERENT scheme — see `webhooks.verifySignature`.
 */
export function signRequest(
  method: string,
  path: string,
  timestamp: string,
  body: string,
  secret: string,
): string {
  const stringToSign = `${method}${path}${timestamp}${body}`
  return createHmac('sha256', secret).update(stringToSign).digest('hex')
}

// ─────────────────────────────────────────────────────────────────────────────
// Header construction
// ─────────────────────────────────────────────────────────────────────────────

export interface BuildHeadersOptions {
  /** Idempotency key (passed through to `Idempotency-Key` header). */
  idempotencyKey?: string
  /**
   * Local request id (correlates with structured logs). Generated if not
   * provided so every request has a stable id on both the wire and the logs.
   */
  requestId?: string
}

/**
 * Build the canonical PaySwap request headers for an outbound REST call.
 *
 * Headers:
 *  - `Authorization: Bearer {apiKey}`  — always sent.
 *  - `Content-Type: application/json`  — always sent.
 *  - `X-PaySwap-Environment: {env}`    — `sandbox` | `production`.
 *  - `X-Request-Id: {uuid}`            — local correlation id.
 *  - `Idempotency-Key: {key}`          — only if `idempotencyKey` is set.
 *  - `X-PaySwap-Timestamp: {unix}`     — only if `apiSecret` is set.
 *  - `X-PaySwap-Signature: {hex}`      — only if `apiSecret` is set.
 *
 * Returns `{ headers, requestId }` so the caller can log the requestId
 * (it's used by `PaySwapClient.request`'s structured logging).
 */
export function buildHeaders(
  config: PaySwapConfig,
  method: string,
  path: string,
  body: string,
  opts?: BuildHeadersOptions,
): { headers: Record<string, string>; requestId: string } {
  const requestId = opts?.requestId ?? randomUUID()
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`,
    'Content-Type': 'application/json',
    'X-PaySwap-Environment': config.environment,
    'X-Request-Id': requestId,
  }
  if (opts?.idempotencyKey) {
    headers['Idempotency-Key'] = opts.idempotencyKey
  }
  // Request signing — required in production, optional in dev/sandbox.
  // When `apiSecret` is empty/undefined, signing is skipped (sandbox endpoints
  // typically accept unsigned requests; production endpoints will 401).
  if (config.apiSecret) {
    const timestamp = Math.floor(Date.now() / 1000).toString()
    const signature = signRequest(
      method,
      path,
      timestamp,
      body,
      config.apiSecret,
    )
    headers['X-PaySwap-Timestamp'] = timestamp
    headers['X-PaySwap-Signature'] = signature
  }
  return { headers, requestId }
}

// ─────────────────────────────────────────────────────────────────────────────
// Idempotency key generation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Generate a fresh idempotency key. Format: `payswap_{prefix}_{uuid}`.
 *
 * The `prefix` is sanitised (alphanumeric + `_`/`-` only, max 32 chars) so
 * the resulting key is safe to use as a header value AND as a Prisma
 * `IdempotencyKey.key` (which has a unique constraint).
 *
 * When no prefix is supplied, `'req'` is used (the key is still unique thanks
 * to the UUID suffix).
 *
 * Used by `PaySwapClient.request` to auto-stamp POST requests with an
 * idempotency key when the caller didn't provide one — this makes retries
 * safe (PaySwap dedups on `Idempotency-Key`).
 */
export function generateIdempotencyKey(prefix?: string): string {
  const sanitized = prefix
    ? prefix
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 32)
    : 'req'
  const p = sanitized || 'req'
  return `payswap_${p}_${randomUUID()}`
}
