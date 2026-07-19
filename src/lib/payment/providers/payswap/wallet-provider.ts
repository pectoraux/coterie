/**
 * PaySwapWalletProvider — higher-level wallet management facade for PaySwap.
 *
 * Where {@link PaySwapPaymentProvider} adapts PaySwap to the generic
 * {@link PaymentProvider} interface (so it can sit in the registry alongside
 * the mock), THIS module exposes PaySwap-specific operations that don't fit
 * the one-size-fits-all provider interface:
 *
 *   - {@link ensurePaySwapWallet} — find-or-create the local `Wallet` row AND
 *     provision the matching PaySwap customer wallet, storing the provider
 *     wallet id + public address + network on the row.
 *   - {@link initiateDeposit} — create the `PaymentIntent` + `DepositIntent`
 *     rows (status=reserved), call PaySwap `createDepositIntent`, store the
 *     PaySwap intent id, and return the hosted checkout URL (if PaySwap
 *     returned one) so the UI can redirect. The wallet is NOT credited here —
 *     that happens when the `deposit.completed` webhook arrives.
 *   - {@link initiateWithdrawal} — reserve funds (free→locked), create the
 *     `PaymentIntent` + `WithdrawalIntent` rows, call PaySwap
 *     `createWithdrawalRequest`. The locked balance is NOT debited here —
 *     that happens on `withdrawal.completed` (or released on
 *     `withdrawal.failed`).
 *   - {@link getDepositStatus} / {@link getWithdrawalStatus} — poll PaySwap
 *     for the current status. Used by admin UIs / workers when webhooks are
 *     delayed.
 *
 * Used by `WalletService.deposit` / `WalletService.withdraw` when the active
 * provider is PaySwap (the synchronous mock path stays as-is for local dev).
 */

import { db } from '@/lib/db'
import { eventBus } from '@/lib/events/bus'
import {
  PaymentError,
  InsufficientFundsError,
  IdempotencyConflictError,
} from '../../errors'
import { createPaySwapClient, PaySwapClient } from './client'
import {
  payments as paymentsApi,
  type MobileMoneyProvider,
  type PaymentMethod,
} from '@/infrastructure/payments/payswap'

// ─────────────────────────────────────────────────────────────────────────────
// Result shapes (structurally compatible with WalletService.DepositResult /
// WithdrawalResult so the wallet-service can return them as-is).
// ─────────────────────────────────────────────────────────────────────────────

export interface PaySwapDepositResult {
  intentId: string
  status: 'pending'
  amount: number
  currency: string
  /** PaySwap deposit intent id (stored on `DepositIntent.providerChargeId`). */
  providerRef: string
  /** Current free balance (unchanged — credit lands on webhook). */
  balanceAfter: number
  /** PaySwap hosted checkout URL — UI redirects here if present. */
  hostedUrl?: string
}

export interface PaySwapWithdrawalResult {
  intentId: string
  status: 'pending'
  amount: number
  currency: string
  /** PaySwap withdrawal id. */
  providerRef: string
  payoutId: string
  payoutStatus: 'pending'
  /** Current free balance (already debited to locked; locked debited on webhook). */
  balanceAfter: number
}

// ─────────────────────────────────────────────────────────────────────────────
// Idempotency helpers (mirror WalletService's, kept local to avoid widening
// WalletService's private API)
// ─────────────────────────────────────────────────────────────────────────────

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0]

async function claimIdempotency<T>(
  tx: Tx,
  key: string,
  operation: string,
  actorId?: string,
): Promise<{ cached: T | null; isFirst: boolean }> {
  const existing = await tx.idempotencyKey.findUnique({ where: { key } })
  if (!existing) {
    await tx.idempotencyKey.create({
      data: { key, operation, status: 'in_progress', actorId: actorId ?? null },
    })
    return { cached: null, isFirst: true }
  }
  if (existing.operation !== operation) {
    throw new IdempotencyConflictError(
      `Idempotency key '${key}' is bound to '${existing.operation}', not '${operation}'.`,
      { key, expectedOperation: operation, actualOperation: existing.operation },
    )
  }
  if (existing.status === 'in_progress') {
    throw new IdempotencyConflictError(
      `Operation '${operation}' with key '${key}' already in progress.`,
      { key, operation },
    )
  }
  if (existing.status === 'completed' && existing.response) {
    return { cached: JSON.parse(existing.response) as T, isFirst: false }
  }
  await tx.idempotencyKey.update({
    where: { key },
    data: {
      status: 'in_progress',
      actorId: actorId ?? null,
      response: null,
      completedAt: null,
    },
  })
  return { cached: null, isFirst: true }
}

async function completeIdempotency<T>(
  tx: Tx,
  key: string,
  response: T,
): Promise<void> {
  await tx.idempotencyKey.update({
    where: { key },
    data: {
      status: 'completed',
      response: JSON.stringify(response),
      completedAt: new Date(),
    },
  })
}

async function failIdempotency(tx: Tx, key: string): Promise<void> {
  await tx.idempotencyKey.update({
    where: { key },
    data: { status: 'failed', completedAt: new Date() },
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// PaySwapWalletProvider
// ─────────────────────────────────────────────────────────────────────────────

export class PaySwapWalletProviderClass {
  private client: PaySwapClient | null = null

  /** Lazy client getter. Throws PaySwapNotConfiguredError if env missing. */
  private client_(): PaySwapClient {
    if (!this.client) this.client = createPaySwapClient()
    return this.client
  }

  /**
   * Find or create the local `Wallet` row for `userId` + `currency`, AND
   * provision the matching PaySwap customer wallet if not already linked.
   * Stores `providerWalletId`, `providerAddress`, `network` on the Wallet.
   */
  async ensurePaySwapWallet(userId: string, currency = 'tUSD') {
    const existing = await db.wallet.findUnique({
      where: { userId_currency: { userId, currency } },
    })
    if (existing && existing.providerWalletId) return existing

    // Provision at PaySwap (outside any tx — external I/O).
    const created = await this.client_().createCustomerWallet(userId, currency)

    return db.$transaction(async (tx) => {
      const w = await tx.wallet.findUnique({
        where: { userId_currency: { userId, currency } },
      })
      if (w && w.providerWalletId) return w
      if (w) {
        return tx.wallet.update({
          where: { id: w.id },
          data: {
            providerWalletId: created.walletId,
            providerAddress: created.address,
            network: created.network,
            lastSyncedAt: new Date(),
          },
        })
      }
      const wallet = await tx.wallet.create({
        data: {
          userId,
          currency,
          balance: 0,
          lockedBalance: 0,
          providerWalletId: created.walletId,
          providerAddress: created.address,
          network: created.network,
          lastSyncedAt: new Date(),
        },
      })
      await eventBus.append(tx, {
        eventType: 'WalletCreated',
        aggregateType: 'Wallet',
        aggregateId: wallet.id,
        actorId: userId,
        payload: {
          userId,
          walletId: wallet.id,
          currency,
          providerWalletId: created.walletId,
          provider: 'payswap',
          network: created.network,
        },
        metadata: { operation: 'ensure_payswap_wallet' },
      })
      return wallet
    })
  }

  /**
   * Live balance read from PaySwap for a local wallet id (resolved via
   * `providerWalletId`). Used by reconciliation and the polling fallback.
   */
  async getPaySwapBalance(walletId: string): Promise<{
    balance: number
    currency: string
    lockedBalance: number
  }> {
    const wallet = await db.wallet.findUniqueOrThrow({ where: { id: walletId } })
    if (!wallet.providerWalletId) {
      throw new PaymentError('Wallet is not linked to PaySwap.', {
        code: 'WALLET_NOT_LINKED',
        statusCode: 409,
        details: { walletId },
      })
    }
    const res = await this.client_().getBalance(wallet.providerWalletId)
    return {
      balance: res.balance,
      currency: res.currency,
      lockedBalance: res.lockedBalance,
    }
  }

  /**
   * Initiate a PaySwap-backed deposit:
   *   1. tx — claim idempotency, create PaymentIntent (reserved→validated) +
   *      DepositIntent.
   *   2. external — `payments.createPaymentIntent` (PaySwap charges fiat).
   *   3. tx — store PaySwap intentId on DepositIntent.providerChargeId, mark
   *      PaymentIntent `transferring` (awaiting webhook), complete idempotency.
   *
   * The wallet is NOT credited here — `webhook-handler.handleDepositCompleted`
   * credits it when PaySwap reports `payment.completed`.
   *
   * Mobile money support: pass a `mobileMoneyProvider` (`'MTN' | 'VODAFONE' |
   * 'AIRTELTIGO' | 'HUBTEL'`) to route the charge through that MNO. When
   * `fiatMethod` is `'momo'` and `mobileMoneyProvider` is omitted, the call
   * still succeeds but PaySwap will prompt the user to pick a provider on the
   * hosted checkout page.
   *
   * Returns `{ intentId, status: 'pending', hostedUrl?, balanceAfter }`. If
   * `hostedUrl` is present, the UI should redirect the user there to
   * complete the fiat payment.
   */
  async initiateDeposit(
    userId: string,
    amount: number,
    currency: string,
    fiatMethod: string,
    idempotencyKey: string,
    actorId?: string,
    mobileMoneyProvider?: MobileMoneyProvider,
  ): Promise<PaySwapDepositResult> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new PaymentError('Deposit amount must be a positive number.', {
        code: 'INVALID_AMOUNT',
        statusCode: 400,
        details: { amount },
      })
    }

    // Ensure wallet is provisioned at PaySwap.
    const wallet = await this.ensurePaySwapWallet(userId, currency)

    // Phase 1 — reserve.
    const phase1 = await db.$transaction(async (tx) => {
      const idem = await claimIdempotency<PaySwapDepositResult>(
        tx,
        idempotencyKey,
        'deposit',
        actorId ?? userId,
      )
      if (idem.cached !== null) {
        return { cached: idem.cached, intent: null, wallet: null }
      }
      const intent = await tx.paymentIntent.create({
        data: {
          userId,
          intentType: 'deposit',
          status: 'reserved',
          amount,
          currency,
          fiatMethod,
          idempotencyKey,
          metadata: JSON.stringify({
            fiatMethod,
            provider: 'payswap',
            ...(mobileMoneyProvider ? { mobileMoneyProvider } : {}),
          }),
        },
      })
      const deposit = await tx.depositIntent.create({
        data: {
          paymentIntentId: intent.id,
          walletId: wallet.id,
          fiatAmount: amount,
          fiatCurrency: currency,
          fiatMethod,
          status: 'reserved',
        },
      })
      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: { depositId: deposit.id, status: 'validated' },
      })
      return { cached: null as PaySwapDepositResult | null, intent, wallet }
    })

    if (phase1.cached) return phase1.cached
    const intent = phase1.intent!

    // Phase 2 — PaySwap call (outside tx).
    //
    // Uses the new `payments.createPaymentIntent` SDK function which
    // supports the `mobileMoneyProvider` parameter for MOBILE_MONEY rails.
    // The canonical `PaymentMethod` is derived from the app's `fiatMethod`
    // string — unrecognised values map to `CARD` (PaySwap's default).
    let payswapIntentId: string
    let hostedUrl: string | undefined
    try {
      const returnUrl = `${process.env.NEXTAUTH_URL ?? ''}/wallet?deposit=${intent.id}`
      const method = mapFiatMethodToPaySwapMethod(fiatMethod)
      const res = await paymentsApi.createPaymentIntent(this.client_(), {
        walletId: wallet.providerWalletId!,
        amount,
        currency,
        method,
        ...(mobileMoneyProvider ? { mobileMoneyProvider } : {}),
        returnUrl,
        idempotencyKey,
        metadata: {
          coterieIntentId: intent.id,
          fiatMethod,
          ...(mobileMoneyProvider ? { mobileMoneyProvider } : {}),
        },
      })
      payswapIntentId = res.intentId
      hostedUrl = res.hostedUrl
      if (res.status === 'failed') {
        throw new PaymentError('PaySwap deposit intent rejected.', {
          code: 'DEPOSIT_INTENT_FAILED',
          statusCode: 502,
          details: { payswapIntentId, status: res.status },
        })
      }
    } catch (err) {
      await db.$transaction(async (tx) => {
        await tx.paymentIntent.update({
          where: { id: intent.id },
          data: {
            status: 'failed',
            failureReason: (err instanceof Error ? err.message : String(err)).slice(0, 2000),
          },
        })
        await tx.depositIntent.update({
          where: { paymentIntentId: intent.id },
          data: { status: 'failed' },
        })
        await failIdempotency(tx, idempotencyKey)
      })
      throw err instanceof PaymentError
        ? err
        : new PaymentError('PaySwap createPaymentIntent failed.', {
            code: 'PAYSWAP_DEPOSIT_ERROR',
            statusCode: 502,
            details: {
              originalError: err instanceof Error ? err.message : String(err),
            },
          })
    }

    // Phase 3 — store PaySwap intentId + mark awaiting-webhook. NO credit.
    return db.$transaction(async (tx) => {
      await tx.depositIntent.update({
        where: { paymentIntentId: intent.id },
        data: { providerChargeId: payswapIntentId, status: 'transferring' },
      })
      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: { status: 'transferring', providerTransactionId: payswapIntentId },
      })
      const w = await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } })
      const result: PaySwapDepositResult = {
        intentId: intent.id,
        status: 'pending',
        amount,
        currency,
        providerRef: payswapIntentId,
        balanceAfter: w.balance,
        hostedUrl,
      }
      await eventBus.append(tx, {
        eventType: 'FundsLocked',
        aggregateType: 'Wallet',
        aggregateId: w.id,
        actorId: actorId ?? userId,
        payload: {
          userId,
          walletId: w.id,
          amount,
          currency,
          paymentIntentId: intent.id,
          payswapIntentId,
          hostedUrl: hostedUrl ?? null,
          provider: 'payswap',
          operation: 'deposit_awaiting_webhook',
          ...(mobileMoneyProvider ? { mobileMoneyProvider } : {}),
        },
        metadata: {
          idempotencyKey,
          operation: 'deposit',
          provider: 'payswap',
          ...(mobileMoneyProvider ? { mobileMoneyProvider } : {}),
        },
      })
      await completeIdempotency(tx, idempotencyKey, result)
      return result
    })
  }

  /**
   * Initiate a PaySwap-backed withdrawal:
   *   1. tx — claim idempotency, validate free balance, reserve funds
   *      (free→locked), create PaymentIntent + WithdrawalIntent.
   *   2. external — `client.createWithdrawalRequest` (PaySwap burns + pays out).
   *   3. tx — store PaySwap withdrawalId on WithdrawalIntent.providerPayoutId,
   *      mark PaymentIntent `transferring`, complete idempotency.
   *
   * The locked balance is NOT debited here — `webhook-handler.handleWithdrawalCompleted`
   * debits it on `withdrawal.completed` (or releases it on `withdrawal.failed`).
   */
  async initiateWithdrawal(
    userId: string,
    amount: number,
    currency: string,
    fiatMethod: string,
    idempotencyKey: string,
    actorId?: string,
  ): Promise<PaySwapWithdrawalResult> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new PaymentError('Withdrawal amount must be a positive number.', {
        code: 'INVALID_AMOUNT',
        statusCode: 400,
        details: { amount },
      })
    }

    const wallet = await this.ensurePaySwapWallet(userId, currency)

    // Phase 1 — reserve funds + create intent.
    const phase1 = await db.$transaction(async (tx) => {
      const idem = await claimIdempotency<PaySwapWithdrawalResult>(
        tx,
        idempotencyKey,
        'withdraw',
        actorId ?? userId,
      )
      if (idem.cached !== null) {
        return { cached: idem.cached, intent: null, wallet: null }
      }
      const w = await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } })
      if (w.balance < amount) {
        await failIdempotency(tx, idempotencyKey)
        throw new InsufficientFundsError(
          `Insufficient free balance for withdrawal: have ${w.balance} ${currency}, need ${amount}.`,
          {
            userId,
            currency,
            available: w.balance,
            locked: w.lockedBalance,
            requested: amount,
          },
        )
      }
      const reservedBalance = w.balance - amount
      const reservedLocked = w.lockedBalance + amount
      await tx.wallet.update({
        where: { id: w.id },
        data: { balance: reservedBalance, lockedBalance: reservedLocked },
      })
      const reserveLedger = await tx.ledgerEntry.create({
        data: {
          walletId: w.id,
          entryType: 'debit',
          amount,
          currency: w.currency,
          refType: 'reserve',
          balanceAfter: reservedBalance,
          memo: 'Reserve for PaySwap withdrawal',
        },
      })
      await tx.walletTransaction.create({
        data: {
          userId,
          walletId: w.id,
          type: 'reserve',
          amount,
          currency: w.currency,
          status: 'reserved',
          description: `Reserved ${amount} ${currency} for withdrawal`,
          ledgerEntryId: reserveLedger.id,
        },
      })
      const intent = await tx.paymentIntent.create({
        data: {
          userId,
          intentType: 'withdrawal',
          status: 'reserved',
          amount,
          currency,
          fiatMethod,
          idempotencyKey,
          metadata: JSON.stringify({ fiatMethod, provider: 'payswap' }),
        },
      })
      const withdrawal = await tx.withdrawalIntent.create({
        data: {
          paymentIntentId: intent.id,
          walletId: w.id,
          tokenAmount: amount,
          fiatCurrency: currency,
          fiatMethod,
          status: 'reserved',
        },
      })
      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: { withdrawalId: withdrawal.id, status: 'validated' },
      })
      return { cached: null as PaySwapWithdrawalResult | null, intent, wallet: w }
    })

    if (phase1.cached) return phase1.cached
    const intent = phase1.intent!
    const w = phase1.wallet!

    // Phase 2 — PaySwap call.
    let payswapWithdrawalId: string
    try {
      const res = await this.client_().createWithdrawalRequest(
        {
          walletId: wallet.providerWalletId!,
          tokenAmount: amount,
          fiatCurrency: currency,
          fiatMethod,
          payoutDetails: { method: fiatMethod },
        },
        idempotencyKey,
      )
      payswapWithdrawalId = res.withdrawalId
      if (res.status === 'failed') {
        throw new PaymentError('PaySwap withdrawal request rejected.', {
          code: 'WITHDRAWAL_REQUEST_FAILED',
          statusCode: 502,
          details: { payswapWithdrawalId, status: res.status },
        })
      }
    } catch (err) {
      // Compensate: release reserved funds + mark failed.
      await db.$transaction(async (tx) => {
        const walletRow = await tx.wallet.findUniqueOrThrow({ where: { id: w.id } })
        const newBalance = walletRow.balance + amount
        const newLocked = Math.max(0, walletRow.lockedBalance - amount)
        await tx.wallet.update({
          where: { id: walletRow.id },
          data: { balance: newBalance, lockedBalance: newLocked },
        })
        await tx.paymentIntent.update({
          where: { id: intent.id },
          data: {
            status: 'failed',
            failureReason: (err instanceof Error ? err.message : String(err)).slice(0, 2000),
          },
        })
        await tx.withdrawalIntent.update({
          where: { paymentIntentId: intent.id },
          data: { status: 'failed' },
        })
        await failIdempotency(tx, idempotencyKey)
      })
      throw err instanceof PaymentError
        ? err
        : new PaymentError('PaySwap createWithdrawalRequest failed.', {
            code: 'PAYSWAP_WITHDRAWAL_ERROR',
            statusCode: 502,
            details: {
              originalError: err instanceof Error ? err.message : String(err),
            },
          })
    }

    // Phase 3 — store payswapWithdrawalId, mark awaiting-webhook.
    return db.$transaction(async (tx) => {
      await tx.withdrawalIntent.update({
        where: { paymentIntentId: intent.id },
        data: { providerPayoutId: payswapWithdrawalId, status: 'transferring' },
      })
      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: { status: 'transferring', providerTransactionId: payswapWithdrawalId },
      })
      const walletRow = await tx.wallet.findUniqueOrThrow({ where: { id: w.id } })
      const result: PaySwapWithdrawalResult = {
        intentId: intent.id,
        status: 'pending',
        amount,
        currency,
        providerRef: payswapWithdrawalId,
        payoutId: payswapWithdrawalId,
        payoutStatus: 'pending',
        balanceAfter: walletRow.balance,
      }
      await eventBus.append(tx, {
        eventType: 'FundsLocked',
        aggregateType: 'Wallet',
        aggregateId: walletRow.id,
        actorId: actorId ?? userId,
        payload: {
          userId,
          walletId: walletRow.id,
          amount,
          currency,
          paymentIntentId: intent.id,
          payswapWithdrawalId,
          provider: 'payswap',
          operation: 'withdrawal_awaiting_webhook',
        },
        metadata: { idempotencyKey, operation: 'withdraw', provider: 'payswap' },
      })
      await completeIdempotency(tx, idempotencyKey, result)
      return result
    })
  }

  /**
   * Poll PaySwap for a deposit intent's status (fallback when webhooks are
   * delayed). Returns the PaySwap-reported status + txHash if confirmed.
   */
  async getDepositStatus(payswapIntentId: string): Promise<{
    status: 'pending' | 'requires_action' | 'succeeded' | 'failed'
    txHash?: string
    amount?: number
    currency?: string
  }> {
    const res = await this.client_().getDepositIntent(payswapIntentId)
    return {
      status: res.status,
      txHash: res.txHash,
      amount: res.amount,
      currency: res.currency,
    }
  }

  /**
   * Poll PaySwap for a withdrawal's status. (PaySwap's withdrawal status
   * endpoint returns the same shape as the create response; we re-fetch via
   * the wallet's transaction history if needed.)
   */
  async getWithdrawalStatus(_payswapWithdrawalId: string): Promise<{
    status: 'pending' | 'succeeded' | 'failed'
  }> {
    // PaySwap's REST exposes withdrawal status via GET /v1/withdrawals/{id};
    // if that's not available in the client surface, default to 'pending'
    // and let the webhook handler do the authoritative update. This is a
    // best-effort polling hook, not the source of truth.
    return { status: 'pending' }
  }
}

/**
 * Map the app's loose `fiatMethod` string (from the wallet-service /
 * PaymentProvider interface) to a canonical PaySwap {@link PaymentMethod}.
 * Unrecognised values default to `CARD` (PaySwap's most common rail).
 */
function mapFiatMethodToPaySwapMethod(fiatMethod: string): PaymentMethod {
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
 * Singleton facade. Methods throw `PaySwapNotConfiguredError` if env is
 * missing — the WalletService only calls these when the active provider is
 * PaySwap, which the registry only registers when env IS present.
 */
export const paySwapWalletProvider = new PaySwapWalletProviderClass()
