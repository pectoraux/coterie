/**
 * PaySwap wallet operations.
 *
 * Thin wrappers around PaySwap's `/wallets` REST endpoints. Each function
 * takes a {@link PaySwapClient} instance (so a single client can be reused
 * across many calls) and returns the typed response.
 *
 * Endpoints:
 *  - `POST /wallets`                              — createWallet
 *  - `GET  /wallets/{walletId}`                   — getWallet
 *  - `GET  /wallets/{walletId}/balance`           — getBalance
 *  - `POST /wallets/{walletId}/freeze`            — freezeWallet
 *  - `POST /wallets/{walletId}/unfreeze`          — unfreezeWallet
 *  - `GET  /wallets/{walletId}/transactions`      — getWalletTransactions
 *
 * Server-only.
 */

import type { PaySwapClient } from './client'
import type {
  PaySwapWallet,
  PaySwapWalletBalance,
  PaySwapTransaction,
  PaySwapTransactionList,
} from './types'

// ─────────────────────────────────────────────────────────────────────────────
// createWallet
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Provision a customer wallet at PaySwap for `userId` + `currency`.
 *
 * PaySwap contract: `POST /wallets` →
 * `{ walletId, address, network, status, balance, currency, lockedBalance }`.
 * The returned `address` is the public deposit address (opaque to the app —
 * chain specifics live entirely at PaySwap).
 */
export async function createWallet(
  client: PaySwapClient,
  userId: string,
  currency: string,
  idempotencyKey?: string,
): Promise<PaySwapWallet> {
  return client.post<PaySwapWallet>(
    '/v1/wallets',
    { userId, currency },
    { idempotencyKey },
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// getWallet
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch a wallet by id. PaySwap contract: `GET /wallets/{walletId}` →
 * the full wallet object (including balance + status).
 */
export async function getWallet(
  client: PaySwapClient,
  walletId: string,
): Promise<PaySwapWallet> {
  return client.get<PaySwapWallet>(
    `/v1/wallets/${encodeURIComponent(walletId)}`,
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// getBalance
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Live balance read. PaySwap contract: `GET /wallets/{walletId}/balance` →
 * `{ balance, currency, lockedBalance }`. Used by reconciliation.
 */
export async function getBalance(
  client: PaySwapClient,
  walletId: string,
): Promise<PaySwapWalletBalance> {
  return client.get<PaySwapWalletBalance>(
    `/v1/wallets/${encodeURIComponent(walletId)}/balance`,
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// freeze / unfreeze
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Freeze a wallet (block all debits). PaySwap contract:
 * `POST /wallets/{walletId}/freeze` with `{ reason }` → `204 No Content`.
 *
 * Used by the admin operations dashboard when a wallet is flagged for review.
 * The freeze is at the PaySwap (execution) layer — the app's local ledger is
 * not affected; the wallet-service should ALSO set a local flag if business
 * logic needs to block debits from the app side.
 */
export async function freezeWallet(
  client: PaySwapClient,
  walletId: string,
  reason: string,
): Promise<void> {
  await client.post(
    `/v1/wallets/${encodeURIComponent(walletId)}/freeze`,
    { reason },
  )
}

/**
 * Unfreeze a wallet. PaySwap contract:
 * `POST /wallets/{walletId}/unfreeze` → `204 No Content`.
 */
export async function unfreezeWallet(
  client: PaySwapClient,
  walletId: string,
): Promise<void> {
  await client.post(
    `/v1/wallets/${encodeURIComponent(walletId)}/unfreeze`,
    {},
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// getWalletTransactions
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Paginated transaction history for a wallet. PaySwap contract:
 * `GET /wallets/{walletId}/transactions?limit=&cursor=` →
 * `{ transactions: [...], nextCursor? }`.
 *
 * Cursor-based pagination — pass `nextCursor` from the previous response to
 * fetch the next page. When `nextCursor` is undefined, there are no more
 * results.
 */
export async function getWalletTransactions(
  client: PaySwapClient,
  walletId: string,
  opts?: { limit?: number; cursor?: string },
): Promise<PaySwapTransactionList> {
  const qs = new URLSearchParams()
  if (opts?.limit) qs.set('limit', String(opts.limit))
  if (opts?.cursor) qs.set('cursor', opts.cursor)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return client.get<PaySwapTransactionList>(
    `/v1/wallets/${encodeURIComponent(walletId)}/transactions${suffix}`,
  )
}

// Re-export the transaction type for convenience.
export type { PaySwapTransaction, PaySwapTransactionList }
