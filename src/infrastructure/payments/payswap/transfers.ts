/**
 * PaySwap transfer operations.
 *
 * Thin wrappers around PaySwap's `/transfers` REST endpoints. Transfers move
 * twin tokens internally between two PaySwap wallets (subscription payments,
 * upkeep splits, escrow releases, fees). PaySwap executes the transfer
 * synchronously and returns the on-chain `txHash`.
 *
 * Endpoints:
 *  - `POST /transfers`                   — createTransfer
 *  - `GET  /transfers/{transferId}`      — getTransferStatus
 *  - `GET  /transfers?walletId=…`        — listTransfers
 *
 * Server-only.
 */

import type { PaySwapClient } from './client'
import type {
  PaySwapTransfer,
  PaySwapTransferList,
} from './types'

// ─────────────────────────────────────────────────────────────────────────────
// createTransfer
// ─────────────────────────────────────────────────────────────────────────────

export interface CreateTransferParams {
  fromWalletId: string
  toWalletId: string
  amount: number
  currency: string
  /** Optional business reference recorded at PaySwap. */
  memo?: string
  /** Idempotency key (auto-generated if not provided for POST). */
  idempotencyKey?: string
}

/**
 * Transfer twin tokens between two PaySwap wallets. PaySwap contract:
 * `POST /transfers` →
 * `{ transferId, txHash, status, amount, currency, from, to }`.
 *
 * The transfer is synchronous from the app's POV — the returned `txHash` is
 * the on-chain transaction hash (PaySwap waits for inclusion before
 * responding). A `transfer.completed` webhook is still delivered for
 * auditability but the app's ledger is updated synchronously by the
 * wallet-service.
 *
 * Idempotent on `idempotencyKey` — PaySwap dedups on the `Idempotency-Key`
 * header, so a retried POST returns the original transfer (not a duplicate).
 */
export async function createTransfer(
  client: PaySwapClient,
  params: CreateTransferParams,
): Promise<PaySwapTransfer> {
  return client.post<PaySwapTransfer>(
    '/v1/transfers',
    {
      fromWalletId: params.fromWalletId,
      toWalletId: params.toWalletId,
      amount: params.amount,
      currency: params.currency,
      ...(params.memo ? { memo: params.memo } : {}),
    },
    { idempotencyKey: params.idempotencyKey },
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// getTransferStatus
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch a transfer by id. PaySwap contract:
 * `GET /transfers/{transferId}` → the full transfer object.
 *
 * Used by reconciliation + the polling fallback.
 */
export async function getTransferStatus(
  client: PaySwapClient,
  transferId: string,
): Promise<PaySwapTransfer> {
  return client.get<PaySwapTransfer>(
    `/v1/transfers/${encodeURIComponent(transferId)}`,
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// listTransfers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Paginated transfer history for a wallet. PaySwap contract:
 * `GET /transfers?walletId=…&limit=&cursor=` →
 * `{ transfers: [...], nextCursor? }`.
 *
 * Returns both incoming and outgoing transfers for the wallet. Filter
 * client-side if you need only one direction (the `from` / `to` fields on
 * each transfer tell you which side this wallet was on).
 */
export async function listTransfers(
  client: PaySwapClient,
  walletId: string,
  opts?: { limit?: number; cursor?: string },
): Promise<PaySwapTransferList> {
  const qs = new URLSearchParams()
  qs.set('walletId', walletId)
  if (opts?.limit) qs.set('limit', String(opts.limit))
  if (opts?.cursor) qs.set('cursor', opts.cursor)
  return client.get<PaySwapTransferList>(`/v1/transfers?${qs.toString()}`)
}
