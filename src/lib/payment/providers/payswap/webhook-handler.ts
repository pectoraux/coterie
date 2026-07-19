/**
 * PaySwapWebhookHandler — verify, parse and dispatch PaySwap webhook events.
 *
 * Signing scheme (documented for support / finance teams):
 *   PaySwap signs the RAW request body (the exact UTF-8 bytes received over
 *   the wire — NOT a re-serialised JSON form) with HMAC-SHA256 using the
 *   shared secret `PAYSWAP_WEBHOOK_SECRET`. The resulting hex digest is sent
 *   in the `X-PaySwap-Signature` header. Verification recomputes the HMAC
 *   and compares it with `timingSafeEqual` to prevent timing oracles.
 *
 * Event envelope:
 *   {
 *     id: "evt_…",                  // PaySwap's event id (== externalId)
 *     type: "deposit.completed" | "deposit.failed" | "withdrawal.completed" |
 *           "withdrawal.failed" | "transfer.completed" |
 *           "wallet.balance_updated" | "payout.completed" | "payout.failed",
 *     createdAt: "2025-01-01T00:00:00Z",
 *     data: {
 *       walletId?, intentId?, transferId?, txHash?,
 *       amount?, currency?, status?
 *     }
 *   }
 *
 * Dispatch is IDEMPOTENT: every handler re-checks the target intent's status
 * before mutating state, so a redelivered event is a no-op even if the
 * `WebhookEvent` row was somehow lost. The route handler also de-dupes on
 * `WebhookEvent.externalId` as a fast path.
 */

import { createHmac, timingSafeEqual } from 'crypto'
import { db } from '@/lib/db'
import { eventBus } from '@/lib/events/bus'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/** Subset of `WebhookEvent.data` fields actually used by Coterie. */
export interface PaySwapWebhookData {
  walletId?: string
  intentId?: string
  transferId?: string
  txHash?: string
  amount?: number
  currency?: string
  status?: string
  [k: string]: unknown
}

/** Canonical PaySwap webhook event envelope. */
export interface PaySwapWebhookEvent {
  id: string
  type: string
  createdAt: string
  data: PaySwapWebhookData
}

export interface ParseWebhookResult {
  verified: boolean
  event?: PaySwapWebhookEvent
  error?: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Signature verification
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Verify a PaySwap webhook signature.
 *
 * Signing scheme: `HMAC-SHA256(rawBody, PAYSWAP_WEBHOOK_SECRET)` as a
 * lowercase hex digest. Compared in constant time. Returns `false` if the
 * secret is unset, the signature is missing, or the digests differ.
 */
export function verifySignature(
  rawBody: string,
  signature: string,
  secret: string,
): boolean {
  if (!secret || !signature) return false
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex')
  const a = Buffer.from(expected)
  const b = Buffer.from(signature)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/**
 * Verify + parse a webhook payload. Returns `{ verified: false, error }` on
 * signature failure or JSON parse error; `{ verified: true, event }` on
 * success.
 */
export function parseWebhook(
  rawBody: string,
  headers: Record<string, string>,
  secret?: string,
): ParseWebhookResult {
  const sig =
    headers['x-payswap-signature'] ??
    headers['X-PaySwap-Signature'] ??
    ''
  const resolvedSecret = secret ?? (process.env.PAYSWAP_WEBHOOK_SECRET ?? '').trim()
  if (!verifySignature(rawBody, sig, resolvedSecret)) {
    return {
      verified: false,
      error: 'Signature verification failed (missing secret, missing header, or digest mismatch).',
    }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawBody)
  } catch (err) {
    return {
      verified: false,
      error: `Invalid JSON body: ${err instanceof Error ? err.message : String(err)}`,
    }
  }
  if (!parsed || typeof parsed !== 'object') {
    return { verified: false, error: 'Webhook body is not a JSON object.' }
  }
  const obj = parsed as Record<string, unknown>
  const id = typeof obj.id === 'string' ? obj.id : ''
  const type = typeof obj.type === 'string' ? obj.type : 'unknown'
  const createdAt =
    typeof obj.createdAt === 'string'
      ? obj.createdAt
      : new Date().toISOString()
  const data =
    (obj.data && typeof obj.data === 'object'
      ? (obj.data as PaySwapWebhookData)
      : {}) as PaySwapWebhookData
  if (!id) {
    return { verified: false, error: 'Webhook envelope missing `id`.' }
  }
  return {
    verified: true,
    event: { id, type, createdAt, data },
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const MISMATCH_TOLERANCE = 0.01

function toLedgerAmount(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

async function sendNotification(
  userId: string,
  type: string,
  title: string,
  body: string,
  data?: Record<string, unknown>,
): Promise<void> {
  try {
    await db.notification.create({
      data: {
        userId,
        channel: 'in_app',
        type,
        title,
        body,
        data: data ? JSON.stringify(data) : null,
        state: 'pending',
      },
    })
  } catch (err) {
    console.warn(
      '[PaySwap webhook] notification write failed (non-fatal):',
      err instanceof Error ? err.message : err,
    )
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Event handlers (each IDEMPOTENT)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `deposit.completed` — credit the wallet for a previously-created deposit
 * intent. Idempotent: if the DepositIntent is already `confirmed`/`finalized`
 * we return early.
 *
 * Side effects (all inside one `db.$transaction`):
 *  - Wallet.balance += amount; `lastSyncedAt = now`.
 *  - LedgerEntry (credit, refType=deposit).
 *  - WalletTransaction (type=deposit, status=completed).
 *  - DepositIntent.status = confirmed; tokensMinted = amount.
 *  - PaymentIntent: confirmed → finalized.
 *  - Outbox: `DepositCompleted`.
 *  - User.twinBalance sync (denormalised column).
 *
 * Plus a best-effort in-app notification outside the tx.
 */
export async function handleDepositCompleted(
  event: PaySwapWebhookEvent,
): Promise<void> {
  const payswapIntentId = event.data.intentId
  const txHash = event.data.txHash
  if (!payswapIntentId) {
    console.warn(
      '[PaySwap webhook] deposit.completed missing intentId; event=',
      event.id,
    )
    return
  }
  const deposit = await db.depositIntent.findFirst({
    where: { providerChargeId: payswapIntentId },
  })
  if (!deposit) {
    console.warn(
      `[PaySwap webhook] deposit.completed: no DepositIntent for payswapIntentId=${payswapIntentId}`,
    )
    return
  }
  if (deposit.status === 'confirmed' || deposit.status === 'finalized') {
    // Idempotent — already processed.
    return
  }

  const amount = deposit.fiatAmount
  const currency = deposit.fiatCurrency
  let userId = ''

  await db.$transaction(async (tx) => {
    const intent = await tx.paymentIntent.findUniqueOrThrow({
      where: { id: deposit.paymentIntentId },
    })
    userId = intent.userId
    if (intent.status === 'confirmed' || intent.status === 'finalized') {
      return // idempotent
    }

    const wallet = await tx.wallet.findUniqueOrThrow({
      where: { id: deposit.walletId },
    })
    const newBalance = wallet.balance + amount
    await tx.wallet.update({
      where: { id: wallet.id },
      data: { balance: newBalance, lastSyncedAt: new Date() },
    })

    const ledgerEntry = await tx.ledgerEntry.create({
      data: {
        walletId: wallet.id,
        entryType: 'credit',
        amount,
        currency: wallet.currency,
        refType: 'deposit',
        refId: intent.id,
        intentId: intent.id,
        balanceAfter: newBalance,
        memo: `Deposit via ${deposit.fiatMethod} (PaySwap)`,
      },
    })
    await tx.walletTransaction.create({
      data: {
        userId: intent.userId,
        walletId: wallet.id,
        type: 'deposit',
        amount,
        currency: wallet.currency,
        status: 'completed',
        description: `Deposited ${amount} ${currency} via ${deposit.fiatMethod}`,
        intentId: intent.id,
        blockchainHash: txHash ?? null,
        ledgerEntryId: ledgerEntry.id,
      },
    })
    await tx.depositIntent.update({
      where: { id: deposit.id },
      data: { status: 'confirmed', tokensMinted: amount },
    })
    await tx.paymentIntent.update({
      where: { id: intent.id },
      data: { status: 'confirmed', blockchainHash: txHash ?? null },
    })

    await eventBus.append(tx, {
      eventType: 'DepositCompleted',
      aggregateType: 'Wallet',
      aggregateId: wallet.id,
      actorId: intent.userId,
      payload: {
        userId: intent.userId,
        walletId: wallet.id,
        amount,
        currency: wallet.currency,
        paymentIntentId: intent.id,
        providerRef: txHash ?? payswapIntentId,
        fiatMethod: deposit.fiatMethod,
        balanceAfter: newBalance,
        source: 'payswap_webhook',
      },
      metadata: {
        webhookEventId: event.id,
        payswapIntentId,
        txHash: txHash ?? null,
        operation: 'deposit',
      },
    })

    await tx.paymentIntent.update({
      where: { id: intent.id },
      data: { status: 'finalized' },
    })

    // Keep denormalised twinBalance in sync.
    await tx.user.update({
      where: { id: intent.userId },
      data: { twinBalance: newBalance },
    })
  })

  if (userId) {
    await sendNotification(
      userId,
      'deposit_completed',
      'Deposit confirmed',
      `Your deposit of ${amount} ${currency} has been confirmed.`,
      { intentId: deposit.paymentIntentId, amount, currency, txHash },
    )
  }
}

/**
 * `deposit.failed` — mark the deposit + payment intent as failed. No balance
 * change (we never credited). Emits `DepositFailed` outbox event + notification.
 */
export async function handleDepositFailed(
  event: PaySwapWebhookEvent,
): Promise<void> {
  const payswapIntentId = event.data.intentId
  if (!payswapIntentId) return
  const deposit = await db.depositIntent.findFirst({
    where: { providerChargeId: payswapIntentId },
  })
  if (!deposit) return
  if (deposit.status === 'failed') return // idempotent

  const reason =
    typeof event.data.status === 'string'
      ? `PaySwap: ${event.data.status}`
      : 'PaySwap deposit failed'

  let userId = ''
  await db.$transaction(async (tx) => {
    const intent = await tx.paymentIntent.findUniqueOrThrow({
      where: { id: deposit.paymentIntentId },
    })
    userId = intent.userId
    if (intent.status === 'failed') return // idempotent
    await tx.depositIntent.update({
      where: { id: deposit.id },
      data: { status: 'failed' },
    })
    await tx.paymentIntent.update({
      where: { id: intent.id },
      data: { status: 'failed', failureReason: reason.slice(0, 2000) },
    })
    await eventBus.append(tx, {
      eventType: 'DepositFailed',
      aggregateType: 'Wallet',
      aggregateId: deposit.walletId,
      actorId: intent.userId,
      payload: {
        userId: intent.userId,
        walletId: deposit.walletId,
        amount: deposit.fiatAmount,
        currency: deposit.fiatCurrency,
        paymentIntentId: intent.id,
        payswapIntentId,
        reason,
        source: 'payswap_webhook',
      },
      metadata: { webhookEventId: event.id, payswapIntentId, operation: 'deposit' },
    })
  })

  if (userId) {
    await sendNotification(
      userId,
      'deposit_failed',
      'Deposit failed',
      `Your deposit of ${deposit.fiatAmount} ${deposit.fiatCurrency} could not be processed: ${reason}`,
      { intentId: deposit.paymentIntentId, payswapIntentId },
    )
  }
}

/**
 * `withdrawal.completed` — finalize the withdrawal. The funds were already
 * reserved (lockedBalance) when the request was created; we now debit the
 * locked balance, write the debit LedgerEntry, and emit `WithdrawalCompleted`.
 * Idempotent on the WithdrawalIntent's status.
 */
export async function handleWithdrawalCompleted(
  event: PaySwapWebhookEvent,
): Promise<void> {
  // PaySwap sends either `withdrawalId` (== our providerPayoutId) or `intentId`.
  const payswapWithdrawalId =
    event.data.withdrawalId ?? event.data.intentId
  const txHash = event.data.txHash
  if (!payswapWithdrawalId) return
  const withdrawal = await db.withdrawalIntent.findFirst({
    where: { providerPayoutId: payswapWithdrawalId },
  })
  if (!withdrawal) return
  if (withdrawal.status === 'confirmed' || withdrawal.status === 'finalized') {
    return // idempotent
  }

  const amount = withdrawal.tokenAmount
  const currency = withdrawal.fiatCurrency
  let userId = ''

  await db.$transaction(async (tx) => {
    const intent = await tx.paymentIntent.findUniqueOrThrow({
      where: { id: withdrawal.paymentIntentId },
    })
    userId = intent.userId
    if (intent.status === 'confirmed' || intent.status === 'finalized') return

    const wallet = await tx.wallet.findUniqueOrThrow({
      where: { id: withdrawal.walletId },
    })
    const newLocked = Math.max(0, wallet.lockedBalance - amount)
    await tx.wallet.update({
      where: { id: wallet.id },
      data: { lockedBalance: newLocked, lastSyncedAt: new Date() },
    })
    const ledgerEntry = await tx.ledgerEntry.create({
      data: {
        walletId: wallet.id,
        entryType: 'debit',
        amount,
        currency: wallet.currency,
        refType: 'withdrawal',
        refId: intent.id,
        intentId: intent.id,
        balanceAfter: wallet.balance,
        memo: `Withdrawal via ${withdrawal.fiatMethod} (PaySwap)`,
      },
    })
    await tx.walletTransaction.create({
      data: {
        userId: intent.userId,
        walletId: wallet.id,
        type: 'withdraw',
        amount,
        currency: wallet.currency,
        status: 'completed',
        description: `Withdrew ${amount} ${currency} via ${withdrawal.fiatMethod}`,
        intentId: intent.id,
        blockchainHash: txHash ?? null,
        ledgerEntryId: ledgerEntry.id,
      },
    })
    await tx.withdrawalIntent.update({
      where: { id: withdrawal.id },
      data: { status: 'confirmed', tokensBurned: amount },
    })
    await tx.paymentIntent.update({
      where: { id: intent.id },
      data: { status: 'confirmed', blockchainHash: txHash ?? null },
    })
    await eventBus.append(tx, {
      eventType: 'WithdrawalCompleted',
      aggregateType: 'Wallet',
      aggregateId: wallet.id,
      actorId: intent.userId,
      payload: {
        userId: intent.userId,
        walletId: wallet.id,
        amount,
        currency: wallet.currency,
        paymentIntentId: intent.id,
        providerRef: txHash ?? payswapWithdrawalId,
        payoutId: payswapWithdrawalId,
        payoutStatus: 'succeeded',
        fiatMethod: withdrawal.fiatMethod,
        balanceAfter: wallet.balance,
        source: 'payswap_webhook',
      },
      metadata: {
        webhookEventId: event.id,
        payswapWithdrawalId,
        txHash: txHash ?? null,
        operation: 'withdraw',
      },
    })
    await tx.paymentIntent.update({
      where: { id: intent.id },
      data: { status: 'finalized' },
    })
  })

  if (userId) {
    await sendNotification(
      userId,
      'withdrawal_completed',
      'Withdrawal completed',
      `Your withdrawal of ${amount} ${currency} has been paid out.`,
      { intentId: withdrawal.paymentIntentId, amount, currency, txHash },
    )
  }
}

/**
 * `withdrawal.failed` — rollback. Release the reserved funds (locked → free),
 * mark the intent failed, emit `WithdrawalFailed`.
 */
export async function handleWithdrawalFailed(
  event: PaySwapWebhookEvent,
): Promise<void> {
  const payswapWithdrawalId =
    event.data.withdrawalId ?? event.data.intentId
  if (!payswapWithdrawalId) return
  const withdrawal = await db.withdrawalIntent.findFirst({
    where: { providerPayoutId: payswapWithdrawalId },
  })
  if (!withdrawal) return
  if (withdrawal.status === 'failed' || withdrawal.status === 'rolled_back') {
    return // idempotent
  }

  const reason =
    typeof event.data.status === 'string'
      ? `PaySwap: ${event.data.status}`
      : 'PaySwap withdrawal failed'
  const amount = withdrawal.tokenAmount
  let userId = ''

  await db.$transaction(async (tx) => {
    const intent = await tx.paymentIntent.findUniqueOrThrow({
      where: { id: withdrawal.paymentIntentId },
    })
    userId = intent.userId
    if (intent.status === 'failed' || intent.status === 'rolled_back') return

    const wallet = await tx.wallet.findUniqueOrThrow({
      where: { id: withdrawal.walletId },
    })
    // Release the reserved funds back to the free balance.
    const newBalance = wallet.balance + amount
    const newLocked = Math.max(0, wallet.lockedBalance - amount)
    await tx.wallet.update({
      where: { id: wallet.id },
      data: { balance: newBalance, lockedBalance: newLocked, lastSyncedAt: new Date() },
    })
    const ledgerEntry = await tx.ledgerEntry.create({
      data: {
        walletId: wallet.id,
        entryType: 'credit',
        amount,
        currency: wallet.currency,
        refType: 'refund',
        refId: intent.id,
        intentId: intent.id,
        balanceAfter: newBalance,
        memo: `Withdrawal rollback (PaySwap failure)`,
      },
    })
    await tx.walletTransaction.create({
      data: {
        userId: intent.userId,
        walletId: wallet.id,
        type: 'refund',
        amount,
        currency: wallet.currency,
        status: 'completed',
        description: `Refunded ${amount} ${wallet.currency} (failed withdrawal)`,
        intentId: intent.id,
        ledgerEntryId: ledgerEntry.id,
      },
    })
    await tx.withdrawalIntent.update({
      where: { id: withdrawal.id },
      data: { status: 'failed' },
    })
    await tx.paymentIntent.update({
      where: { id: intent.id },
      data: { status: 'rolled_back', failureReason: reason.slice(0, 2000) },
    })
    await eventBus.append(tx, {
      eventType: 'WithdrawalFailed',
      aggregateType: 'Wallet',
      aggregateId: wallet.id,
      actorId: intent.userId,
      payload: {
        userId: intent.userId,
        walletId: wallet.id,
        amount,
        currency: wallet.currency,
        paymentIntentId: intent.id,
        payswapWithdrawalId,
        reason,
        source: 'payswap_webhook',
      },
      metadata: {
        webhookEventId: event.id,
        payswapWithdrawalId,
        operation: 'withdraw',
      },
    })
  })

  if (userId) {
    await sendNotification(
      userId,
      'withdrawal_failed',
      'Withdrawal failed',
      `Your withdrawal of ${amount} ${withdrawal.fiatCurrency} failed. Funds have been returned to your wallet.`,
      { intentId: withdrawal.paymentIntentId, payswapWithdrawalId },
    )
  }
}

/**
 * `transfer.completed` — mark a TransferIntent as confirmed. The actual
 * ledger movements (sender debit / recipient credit) were written when the
 * transfer was initiated (transfer is synchronous from the app's POV); this
 * is just the final confirmation from PaySwap.
 */
export async function handleTransferCompleted(
  event: PaySwapWebhookEvent,
): Promise<void> {
  const payswapTransferId = event.data.transferId
  const txHash = event.data.txHash
  if (!payswapTransferId) return
  const transfer = await db.transferIntent.findFirst({
    where: { providerTransferId: payswapTransferId },
  })
  if (!transfer) return
  if (transfer.status === 'confirmed' || transfer.status === 'finalized') {
    return // idempotent
  }
  await db.$transaction(async (tx) => {
    await tx.transferIntent.update({
      where: { id: transfer.id },
      data: { status: 'confirmed' },
    })
    if (txHash) {
      await tx.paymentIntent.updateMany({
        where: { transferId: transfer.id },
        data: { status: 'confirmed', blockchainHash: txHash },
      })
    }
    await eventBus.append(tx, {
      eventType: 'TransferCompleted',
      aggregateType: 'Wallet',
      aggregateId: transfer.fromWalletId,
      actorId: null,
      payload: {
        transferIntentId: transfer.id,
        fromWalletId: transfer.fromWalletId,
        toWalletId: transfer.toWalletId,
        amount: transfer.amount,
        currency: transfer.currency,
        purpose: transfer.purpose,
        payswapTransferId,
        txHash: txHash ?? null,
        source: 'payswap_webhook',
      },
      metadata: { webhookEventId: event.id, payswapTransferId },
    })
  })
}

/**
 * `wallet.balance_updated` — PaySwap reports the canonical balance changed.
 * Trigger a reconciliation check (creates a BalanceSnapshot). The app's
 * local ledger remains authoritative; the snapshot surfaces drift.
 */
export async function handleWalletBalanceUpdated(
  event: PaySwapWebhookEvent,
): Promise<void> {
  const walletId = event.data.walletId
  if (!walletId) return
  // Look up the local Wallet row by providerWalletId.
  const wallet = await db.wallet.findFirst({
    where: { providerWalletId: walletId },
  })
  if (!wallet) return
  // Lazy import to avoid a cycle at module-load time.
  const { reconcileWallet } = await import('../../reconciliation')
  try {
    await reconcileWallet(wallet.id, { trigger: 'webhook' })
  } catch (err) {
    console.warn(
      '[PaySwap webhook] wallet.balance_updated reconciliation failed (non-fatal):',
      err instanceof Error ? err.message : err,
    )
  }
}

/** `payout.completed` / `payout.failed` — for direct fiat payouts (rare). */
export async function handlePayoutEvent(
  event: PaySwapWebhookEvent,
): Promise<void> {
  // Payouts are tracked via WithdrawalIntent; the withdrawal.* events cover
  // the common path. This handler is a thin audit hook.
  console.log(
    `[PaySwap webhook] payout event ${event.type} for payoutId=${event.data.transferId ?? event.data.intentId}`,
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Dispatcher
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Dispatch a verified webhook event to the appropriate handler. Idempotent
 * at the handler level (handlers re-check target status before mutating).
 *
 * Unknown event types are logged but not failed — PaySwap may add new event
 * types and we don't want to block their delivery.
 */
export async function handleWebhookEvent(
  event: PaySwapWebhookEvent,
): Promise<void> {
  switch (event.type) {
    case 'deposit.completed':
      return handleDepositCompleted(event)
    case 'deposit.failed':
      return handleDepositFailed(event)
    case 'withdrawal.completed':
      return handleWithdrawalCompleted(event)
    case 'withdrawal.failed':
      return handleWithdrawalFailed(event)
    case 'transfer.completed':
      return handleTransferCompleted(event)
    case 'wallet.balance_updated':
      return handleWalletBalanceUpdated(event)
    case 'payout.completed':
    case 'payout.failed':
      return handlePayoutEvent(event)
    default:
      console.warn(
        `[PaySwap webhook] unhandled event type '${event.type}' (event=${event.id}); ignoring.`,
      )
      return
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Namespace export (for callers that prefer `PaySwapWebhookHandler.foo`)
// ─────────────────────────────────────────────────────────────────────────────

export const PaySwapWebhookHandler = {
  verifySignature,
  parseWebhook,
  handleWebhookEvent,
}
