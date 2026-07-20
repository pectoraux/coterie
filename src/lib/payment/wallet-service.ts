import { db } from '@/lib/db'
import type { Prisma } from '@prisma/client'
import type { LedgerEntry } from '@prisma/client'
import { eventBus } from '@/lib/events/bus'
import type { PaymentProvider } from './provider'
import { getPaymentProvider, isPaySwapAsyncProvider } from './registry'
import {
  PaymentError,
  InsufficientFundsError,
  IdempotencyConflictError,
} from './errors'
import { paySwapWalletProvider } from './providers/payswap'

/**
 * WalletService — the ONLY entry point business code uses to move money.
 *
 * It orchestrates the {@link PaymentProvider} abstraction with the Prisma
 * ledger so that every financial operation is:
 *   • **Atomic** — wrapped in `db.$transaction`; either all writes commit or
 *     none do.
 *   • **Idempotent** — keyed by `IdempotencyKey`; a retried request returns the
 *     cached response instead of double-charging.
 *   **Auditable** — every balance change writes an immutable `LedgerEntry`
 *     with `balanceAfter` and a `WalletTransaction` with the provider ref.
 *   • **Event-driven** — emits outbox events (`DepositCompleted`,
 *     `WithdrawalCompleted`, `FundsLocked`, …) inside the same transaction so
 *     subscribers react only to committed state.
 *
 * Vocabulary: this service speaks only in **fiat**, **twin tokens**,
 * **deposit**, **withdraw**, **transfer**, **lock**, **release**, **upkeep**.
 * No blockchain terms leak here — chain/address/hash specifics live entirely
 * in the provider implementation (`mock-provider.ts`).
 *
 * Status flow for intent-based ops (deposit/withdraw/transfer):
 *   `reserved → validated → transferring → confirmed → finalized`
 * (the `draft` state is skipped; intents are created already `reserved`.)
 */

type Tx = Prisma.TransactionClient

/** Provider payment intent with its sub-intent relations populated. */
export type PaymentIntentWithRelations = Prisma.PaymentIntentGetPayload<{
  include: { deposit: true; withdrawal: true; transfer: true }
}>

// ─────────────────────────────────────────────────────────────────────────────
// Public result shapes
// ─────────────────────────────────────────────────────────────────────────────

export interface WalletBalanceResult {
  walletId: string
  userId: string
  currency: string
  /** Free / withdrawable twin tokens. */
  balance: number
  /** Held in reserve / escrow (not withdrawable until released). */
  lockedBalance: number
  /** `balance + lockedBalance`. */
  totalBalance: number
}

export interface DepositResult {
  intentId: string
  /**
   * `'confirmed'` for synchronous providers (mock) — the wallet is credited
   * and the deposit is final. `'pending'` for asynchronous providers
   * (PaySwap) — the intent has been created at the provider but the wallet
   * is NOT credited yet; the `deposit.completed` webhook handler credits it.
   */
  status: 'confirmed' | 'pending'
  amount: number
  currency: string
  /** Opaque provider confirmation reference (tx hash for mock, PaySwap intent id for PaySwap). */
  providerRef: string
  balanceAfter: number
  /**
   * For PaySwap hosted-checkout flows: the URL the UI should redirect the
   * user to in order to complete the fiat payment. `undefined` for the mock
   * provider (synchronous, no redirect).
   */
  hostedUrl?: string
}

export interface WithdrawalResult {
  intentId: string
  /**
   * `'confirmed'` for synchronous providers (mock) — the locked balance is
   * debited and the withdrawal is final. `'pending'` for asynchronous
   * providers (PaySwap) — funds are reserved (locked) and the withdrawal
   * request has been created at the provider; the `withdrawal.completed`
   * webhook handler debits the locked balance (or releases it on failure).
   */
  status: 'confirmed' | 'pending'
  amount: number
  currency: string
  providerRef: string
  payoutId: string
  payoutStatus: 'pending' | 'succeeded' | 'failed'
  balanceAfter: number
}

export interface TransferResult {
  intentId: string
  status: 'confirmed'
  amount: number
  currency: string
  purpose: string
  providerRef: string
  fromBalanceAfter: number
  toBalanceAfter: number
}

export interface LockFundsResult {
  walletId: string
  balanceAfter: number
  lockedBalanceAfter: number
  ledgerEntryId: string
}

export interface ReleaseFundsResult {
  walletId: string
  balanceAfter: number
  lockedBalanceAfter: number
  ledgerEntryId: string
}

export interface CreditUpkeepResult {
  walletId: string
  balanceAfter: number
  ledgerEntryId: string
}

export interface ListOptions {
  limit?: number
  cursor?: string
}

export interface LedgerListOptions extends ListOptions {
  refType?: string
}

export interface IntentListOptions extends ListOptions {
  intentType?: string
  status?: string
}

export interface PaginatedResult<T> {
  items: T[]
  nextCursor: string | null
}

// ─────────────────────────────────────────────────────────────────────────────
// WalletService
// ─────────────────────────────────────────────────────────────────────────────

class WalletService {
  /** Cached provider instance (singletons are cheap; name is cached in registry). */
  private provider: PaymentProvider | null = null

  private async getProvider(): Promise<PaymentProvider> {
    if (!this.provider) this.provider = await getPaymentProvider()
    return this.provider
  }

  /** Clear the cached provider (call after `AppConfig.paymentProvider` changes). */
  resetProviderCache(): void {
    this.provider = null
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Idempotency helpers (transaction-scoped)
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Claim (or inspect) an idempotency key inside a transaction.
   * Returns `{ cached, isFirst }`:
   *   - `cached !== null` → a previous call completed; return its cached response.
   *   - `isFirst === true` → this call owns the key (newly claimed or reclaimed
   *     from a `failed` prior attempt).
   * Throws `IdempotencyConflictError` if the key is `in_progress` (concurrent
   * call) or bound to a different operation.
   */
  private async checkIdempotency<T>(
    tx: Tx,
    key: string,
    operation: string,
    actorId?: string | null,
  ): Promise<{ cached: T | null; isFirst: boolean }> {
    const existing = await tx.idempotencyKey.findUnique({ where: { key } })
    if (!existing) {
      await tx.idempotencyKey.create({
        data: {
          key,
          operation,
          status: 'in_progress',
          actorId: actorId ?? null,
        },
      })
      return { cached: null, isFirst: true }
    }
    if (existing.operation !== operation) {
      throw new IdempotencyConflictError(
        `Idempotency key '${key}' is bound to operation '${existing.operation}', not '${operation}'.`,
        { key, expectedOperation: operation, actualOperation: existing.operation },
      )
    }
    if (existing.status === 'in_progress') {
      throw new IdempotencyConflictError(
        `Operation '${operation}' with key '${key}' is already in progress.`,
        { key, operation },
      )
    }
    if (existing.status === 'completed' && existing.response) {
      return { cached: JSON.parse(existing.response) as T, isFirst: false }
    }
    // status === 'failed' (or completed without response) → reclaim for retry.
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

  private async completeIdempotency<T>(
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

  private async failIdempotency(tx: Tx, key: string): Promise<void> {
    await tx.idempotencyKey.update({
      where: { key },
      data: { status: 'failed', completedAt: new Date() },
    })
  }

  /**
   * Mark an intent (and its sub-intent) as failed after a provider error.
   * Reserved funds are intentionally LEFT LOCKED — the provider may have
   * partially executed (e.g. burned tokens but payout failed). A reconciliation
   * job compares provider balances to the ledger and releases/debits as needed.
   */
  private async compensate(
    intentId: string,
    idempotencyKey: string,
    err: unknown,
  ): Promise<void> {
    const reason = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
    try {
      await db.$transaction(async (tx) => {
        await tx.paymentIntent.updateMany({
          where: { id: intentId },
          data: { status: 'failed', failureReason: reason.slice(0, 2000) },
        })
        await tx.depositIntent.updateMany({
          where: { paymentIntentId: intentId },
          data: { status: 'failed' },
        })
        await tx.withdrawalIntent.updateMany({
          where: { paymentIntentId: intentId },
          data: { status: 'failed' },
        })
        await tx.transferIntent.updateMany({
          where: { paymentIntentId: intentId },
          data: { status: 'failed' },
        })
        await tx.idempotencyKey.updateMany({
          where: { key: idempotencyKey },
          data: { status: 'failed', completedAt: new Date() },
        })
      })
    } catch {
      // Best-effort compensation — never mask the original error.
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Wallet provisioning
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Find or create a `Wallet` row for `userId` + `currency`. If the wallet is
   * new (or missing its provider linkage), provision it at the provider first
   * (outside the transaction — external call) then upsert atomically. Emits a
   * `WalletCreated` outbox event on first creation.
   */
  async ensureWallet(userId: string, currency = 'tUSD') {
    const existing = await db.wallet.findUnique({
      where: { userId_currency: { userId, currency } },
    })
    if (existing && existing.providerWalletId) return existing

    // Provision at the provider (outside any tx — external I/O).
    const provider = await this.getProvider()
    const created = await provider.createWallet(userId, currency)

    return db.$transaction(async (tx) => {
      const w = await tx.wallet.findUnique({
        where: { userId_currency: { userId, currency } },
      })
      if (w && w.providerWalletId) return w
      if (w) {
        // Row existed but lacked provider linkage — fill it in.
        return tx.wallet.update({
          where: { id: w.id },
          data: {
            providerWalletId: created.providerWalletId,
            providerAddress: created.address,
          },
        })
      }
      const wallet = await tx.wallet.create({
        data: {
          userId,
          currency,
          balance: 0,
          lockedBalance: 0,
          providerWalletId: created.providerWalletId,
          providerAddress: created.address,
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
          providerWalletId: created.providerWalletId,
        },
        metadata: { operation: 'ensure_wallet' },
      })
      return wallet
    })
  }

  /**
   * Read the wallet balance from the local ledger (authoritative). If the
   * wallet hasn't been synced with the provider in 5 minutes, cross-check the
   * provider balance for observability — the local ledger is never overwritten
   * by the provider read.
   */
  async getBalance(
    userId: string,
    currency = 'tUSD',
  ): Promise<WalletBalanceResult> {
    const wallet = await this.ensureWallet(userId, currency)
    const staleMs = Date.now() - wallet.updatedAt.getTime()
    if (staleMs > 5 * 60 * 1000 && wallet.providerWalletId) {
      try {
        const provider = await this.getProvider()
        // Cross-check provider balance; our ledger remains authoritative.
        await provider.getBalance(wallet.providerWalletId)
        await db.wallet.update({
          where: { id: wallet.id },
          data: { updatedAt: new Date() },
        })
      } catch {
        // Provider sync is best-effort — never block reads on provider errors.
      }
    }
    return {
      walletId: wallet.id,
      userId: wallet.userId,
      currency: wallet.currency,
      balance: wallet.balance,
      lockedBalance: wallet.lockedBalance,
      totalBalance: wallet.balance + wallet.lockedBalance,
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Deposit (fiat in → twin tokens minted)
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Deposit fiat into the user's wallet: charge fiat at the provider, mint
   * twin tokens 1:1, credit the wallet, write a credit `LedgerEntry` and a
   * `WalletTransaction`, and emit `DepositCompleted`. Idempotent on
   * `idempotencyKey`.
   *
   * Three-phase atomic flow:
   *   1. tx: claim idempotency + create PaymentIntent (reserved→validated) +
   *      DepositIntent.
   *   2. provider: chargeFiat → mintTokens (outside tx).
   *   3. tx: credit wallet + ledger + WalletTransaction + outbox, mark intent
   *      confirmed→finalized, complete idempotency.
   */
  async deposit(
    userId: string,
    amount: number,
    currency: string,
    fiatMethod: string,
    idempotencyKey: string,
    actorId?: string,
  ): Promise<DepositResult> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new PaymentError('Deposit amount must be a positive number.', {
        code: 'INVALID_AMOUNT',
        statusCode: 400,
        details: { amount },
      })
    }

    // ── PaySwap branch (async webhook-driven) ──────────────────────────
    //
    // PaySwap (sandbox + production) is an asynchronous, webhook-driven
    // provider. It does NOT support `mintTokens` (the app must never mint
    // tokens directly) — instead, PaySwap mints as a side effect of a
    // completed deposit, and credits are applied by the `deposit.completed`
    // webhook handler. So we delegate the whole flow to
    // `paySwapWalletProvider.initiateDeposit`, which: (1) reserves the
    // intent, (2) calls PaySwap `createDepositIntent`, (3) stores the
    // PaySwap intent id, (4) returns `{ status: 'pending', hostedUrl? }` —
    // the wallet is NOT credited here.
    //
    // The `payswap-mock` path (below) is synchronous but ALSO does NOT
    // call `mintTokens` — it uses `chargeFiat` (which auto-succeeds and
    // schedules an in-memory credit) and credits the local wallet
    // synchronously. The plain `mock` path (further below) is synchronous
    // and DOES call `mintTokens` (dev only).
    const provider = await this.getProvider()
    if (isPaySwapAsyncProvider(provider.name)) {
      await this.ensureWallet(userId, currency)
      const result = await paySwapWalletProvider.initiateDeposit(
        userId,
        amount,
        currency,
        fiatMethod,
        idempotencyKey,
        actorId,
      )
      return result
    }

    // `payswap-mock` and `mock` both take the synchronous path below.
    // `payswap-mock` skips the `mintTokens` call (boundary enforcement) —
    // `chargeFiat` itself credits the provider's in-memory balance via a
    // simulated webhook.
    const skipMint = provider.name === 'payswap-mock'

    // ── Mock / synchronous provider path ─────────────────────────────────

    // Ensure the wallet + provider wallet exist (seeded wallets may lack a
    // providerWalletId). This is idempotent.
    await this.ensureWallet(userId, currency)

    // Phase 1 — reserve.
    const phase1 = await db.$transaction(async (tx) => {
      const idem = await this.checkIdempotency<DepositResult>(
        tx,
        idempotencyKey,
        'deposit',
        actorId ?? userId,
      )
      if (idem.cached !== null) {
        return { cached: idem.cached, intent: null, wallet: null }
      }
      const wallet = await tx.wallet.findUnique({
        where: { userId_currency: { userId, currency } },
      })
      if (!wallet || !wallet.providerWalletId) {
        await this.failIdempotency(tx, idempotencyKey)
        throw new PaymentError(
          'Wallet not provisioned for this currency. Call ensureWallet first.',
          {
            code: 'WALLET_NOT_FOUND',
            statusCode: 404,
            details: { userId, currency },
          },
        )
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
          metadata: JSON.stringify({ fiatMethod }),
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
      return { cached: null as DepositResult | null, intent, wallet }
    })

    if (phase1.cached) return phase1.cached

    const intent = phase1.intent!
    const wallet = phase1.wallet!
    // `provider` was already resolved at the top of `deposit()` (for the
    // PaySwap branch). Reusing it here avoids a second registry lookup.
    // (We re-resolve via `this.getProvider()` only for type-narrowing safety;
    // it's cached on the instance so this is cheap.)

    // Phase 2 — provider calls (outside tx).
    let providerRef: string
    try {
      const charge = await provider.chargeFiat(
        wallet.providerWalletId!,
        amount,
        currency,
        fiatMethod,
      )
      if (charge.status === 'failed') {
        throw new PaymentError('Fiat charge failed at provider.', {
          code: 'FIAT_CHARGE_FAILED',
          statusCode: 502,
          details: { chargeId: charge.chargeId },
        })
      }
      await db.$transaction(async (tx) => {
        await tx.depositIntent.update({
          where: { paymentIntentId: intent.id },
          data: { providerChargeId: charge.chargeId, status: 'validated' },
        })
        await tx.paymentIntent.update({
          where: { id: intent.id },
          data: {
            status: 'transferring',
            providerTransactionId: charge.chargeId,
          },
        })
      })

      if (skipMint) {
        // payswap-mock: `chargeFiat` already credits the provider's in-memory
        // balance via a simulated webhook (500ms setTimeout). Do NOT call
        // `mintTokens` — the boundary forbids it. Use the chargeId as the
        // providerRef so the ledger entry has a stable reference.
        providerRef = charge.chargeId
      } else {
        const mint = await provider.mintTokens(
          wallet.providerWalletId!,
          amount,
          currency,
          charge.chargeId,
        )
        if (mint.status === 'failed') {
          throw new PaymentError('Twin token mint failed at provider.', {
            code: 'MINT_FAILED',
            statusCode: 502,
            details: { providerRef: mint.txHash },
          })
        }
        providerRef = mint.txHash
      }
    } catch (err) {
      await this.compensate(intent.id, idempotencyKey, err)
      throw err instanceof PaymentError
        ? err
        : new PaymentError('Deposit failed at provider.', {
            code: 'DEPOSIT_PROVIDER_ERROR',
            statusCode: 502,
            details: {
              originalError: err instanceof Error ? err.message : String(err),
            },
          })
    }

    // Phase 3 — finalize.
    return db.$transaction(async (tx) => {
      const w = await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } })
      const newBalance = w.balance + amount
      await tx.wallet.update({
        where: { id: w.id },
        data: { balance: newBalance },
      })
      const ledgerEntry = await tx.ledgerEntry.create({
        data: {
          walletId: w.id,
          entryType: 'credit',
          amount,
          currency: w.currency,
          refType: 'deposit',
          refId: intent.id,
          intentId: intent.id,
          balanceAfter: newBalance,
          memo: `Deposit via ${fiatMethod}`,
        },
      })
      await tx.walletTransaction.create({
        data: {
          userId,
          walletId: w.id,
          type: 'deposit',
          amount,
          currency: w.currency,
          status: 'completed',
          description: `Deposited ${amount} ${currency} via ${fiatMethod}`,
          intentId: intent.id,
          blockchainHash: providerRef,
          ledgerEntryId: ledgerEntry.id,
        },
      })
      await tx.depositIntent.update({
        where: { paymentIntentId: intent.id },
        data: { status: 'confirmed', tokensMinted: amount },
      })
      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: { status: 'confirmed', blockchainHash: providerRef },
      })

      const result: DepositResult = {
        intentId: intent.id,
        status: 'confirmed',
        amount,
        currency,
        providerRef,
        balanceAfter: newBalance,
      }

      await eventBus.append(tx, {
        eventType: 'DepositCompleted',
        aggregateType: 'Wallet',
        aggregateId: w.id,
        actorId: actorId ?? userId,
        payload: {
          userId,
          walletId: w.id,
          amount,
          currency,
          paymentIntentId: intent.id,
          providerRef,
          fiatMethod,
          balanceAfter: newBalance,
        },
        metadata: { idempotencyKey, operation: 'deposit' },
      })

      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: { status: 'finalized' },
      })
      await this.completeIdempotency(tx, idempotencyKey, result)
      return result
    })
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Withdrawal (twin tokens burned → fiat paid out)
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Withdraw fiat from the user's wallet: validate free balance, reserve funds
   * (free→locked), burn twin tokens at the provider, pay out fiat, debit the
   * locked balance, write a debit `LedgerEntry`, emit `WithdrawalCompleted`.
   * Idempotent on `idempotencyKey`. Throws `InsufficientFundsError` if the free
   * balance cannot cover the amount.
   */
  async withdraw(
    userId: string,
    amount: number,
    currency: string,
    fiatMethod: string,
    idempotencyKey: string,
    actorId?: string,
  ): Promise<WithdrawalResult> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new PaymentError('Withdrawal amount must be a positive number.', {
        code: 'INVALID_AMOUNT',
        statusCode: 400,
        details: { amount },
      })
    }

    // ── PaySwap branch (async webhook-driven) ──────────────────────────
    //
    // PaySwap (sandbox + production) does NOT support `burnTokens` (the app
    // must never burn tokens directly) — PaySwap burns as a side effect of a
    // completed withdrawal, and the locked-balance debit is applied by the
    // `withdrawal.completed` webhook handler (or released on
    // `withdrawal.failed`). We delegate to `paySwapWalletProvider.initiateWithdrawal`,
    // which: (1) validates + reserves funds (free→locked), (2) creates the
    // intent, (3) calls PaySwap `createWithdrawalRequest`, (4) returns
    // `{ status: 'pending' }` — the locked balance is NOT debited here.
    //
    // The `payswap-mock` path (below) is synchronous but ALSO does NOT call
    // `burnTokens` — it uses `payoutFiat` (which auto-succeeds and schedules
    // an in-memory debit) and debits the local locked balance synchronously.
    // The plain `mock` path (further below) is synchronous and DOES call
    // `burnTokens` (dev only).
    const provider = await this.getProvider()
    if (isPaySwapAsyncProvider(provider.name)) {
      await this.ensureWallet(userId, currency)
      const result = await paySwapWalletProvider.initiateWithdrawal(
        userId,
        amount,
        currency,
        fiatMethod,
        idempotencyKey,
        actorId,
      )
      return result
    }

    // `payswap-mock` and `mock` both take the synchronous path below.
    // `payswap-mock` skips the `burnTokens` call (boundary enforcement) —
    // `payoutFiat` itself debits the provider's in-memory balance via a
    // simulated webhook.
    const skipBurn = provider.name === 'payswap-mock'

    // ── Mock / synchronous provider path ─────────────────────────────────

    // Ensure the wallet + provider wallet exist (seeded wallets may lack a
    // providerWalletId). This is idempotent.
    await this.ensureWallet(userId, currency)

    // Phase 1 — reserve funds + create intent.
    const phase1 = await db.$transaction(async (tx) => {
      const idem = await this.checkIdempotency<WithdrawalResult>(
        tx,
        idempotencyKey,
        'withdraw',
        actorId ?? userId,
      )
      if (idem.cached !== null) {
        return { cached: idem.cached, intent: null, wallet: null }
      }
      const wallet = await tx.wallet.findUnique({
        where: { userId_currency: { userId, currency } },
      })
      if (!wallet || !wallet.providerWalletId) {
        await this.failIdempotency(tx, idempotencyKey)
        throw new PaymentError(
          'Wallet not provisioned for this currency. Call ensureWallet first.',
          {
            code: 'WALLET_NOT_FOUND',
            statusCode: 404,
            details: { userId, currency },
          },
        )
      }
      if (wallet.balance < amount) {
        await this.failIdempotency(tx, idempotencyKey)
        throw new InsufficientFundsError(
          `Insufficient free balance for withdrawal: have ${wallet.balance} ${currency}, need ${amount}.`,
          {
            userId,
            currency,
            available: wallet.balance,
            locked: wallet.lockedBalance,
            requested: amount,
          },
        )
      }

      // Reserve: free → locked (prevents concurrent double-spend).
      const reservedBalance = wallet.balance - amount
      const reservedLocked = wallet.lockedBalance + amount
      await tx.wallet.update({
        where: { id: wallet.id },
        data: { balance: reservedBalance, lockedBalance: reservedLocked },
      })
      const reserveLedger = await tx.ledgerEntry.create({
        data: {
          walletId: wallet.id,
          entryType: 'debit',
          amount,
          currency: wallet.currency,
          refType: 'reserve',
          balanceAfter: reservedBalance,
          memo: 'Reserve for withdrawal',
        },
      })
      await tx.walletTransaction.create({
        data: {
          userId,
          walletId: wallet.id,
          type: 'reserve',
          amount,
          currency: wallet.currency,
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
          metadata: JSON.stringify({ fiatMethod }),
        },
      })
      const withdrawal = await tx.withdrawalIntent.create({
        data: {
          paymentIntentId: intent.id,
          walletId: wallet.id,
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
      return { cached: null as WithdrawalResult | null, intent, wallet }
    })

    if (phase1.cached) return phase1.cached

    const intent = phase1.intent!
    const wallet = phase1.wallet!
    // `provider` was resolved at the top of `withdraw()` (for the PaySwap
    // branch); reuse the same instance — it's the mock provider here.

    // Phase 2 — burn tokens then pay out fiat.
    let providerRef: string
    let payoutId: string
    let payoutStatus: 'pending' | 'succeeded' | 'failed'
    try {
      if (skipBurn) {
        // payswap-mock: `payoutFiat` already debits the provider's in-memory
        // balance via a simulated webhook (500ms setTimeout). Do NOT call
        // `burnTokens` — the boundary forbids it. Use the payoutId as the
        // providerRef so the ledger entry has a stable reference.
        providerRef = ''
      } else {
        const burn = await provider.burnTokens(
          wallet.providerWalletId!,
          amount,
          currency,
        )
        if (burn.status === 'failed') {
          throw new PaymentError('Twin token burn failed at provider.', {
            code: 'BURN_FAILED',
            statusCode: 502,
            details: { providerRef: burn.txHash },
          })
        }
        providerRef = burn.txHash
      }
      await db.$transaction(async (tx) => {
        await tx.paymentIntent.update({
          where: { id: intent.id },
          data: {
            status: 'transferring',
            ...(providerRef ? { blockchainHash: providerRef } : {}),
          },
        })
      })

      const payout = await provider.payoutFiat(
        wallet.providerWalletId!,
        amount,
        currency,
        fiatMethod,
      )
      if (payout.status === 'failed') {
        throw new PaymentError('Fiat payout failed at provider.', {
          code: 'PAYOUT_FAILED',
          statusCode: 502,
          details: { payoutId: payout.payoutId },
        })
      }
      payoutId = payout.payoutId
      payoutStatus = payout.status
      if (!providerRef) providerRef = payout.payoutId
    } catch (err) {
      // Reserved funds stay locked — provider may have partially executed.
      // A reconciliation job resolves the locked balance later.
      await this.compensate(intent.id, idempotencyKey, err)
      throw err instanceof PaymentError
        ? err
        : new PaymentError('Withdrawal failed at provider.', {
            code: 'WITHDRAWAL_PROVIDER_ERROR',
            statusCode: 502,
            details: {
              originalError: err instanceof Error ? err.message : String(err),
            },
          })
    }

    // Phase 3 — finalize: debit locked balance.
    return db.$transaction(async (tx) => {
      const w = await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } })
      const newLocked = w.lockedBalance - amount
      await tx.wallet.update({
        where: { id: w.id },
        data: { lockedBalance: newLocked },
      })
      const ledgerEntry = await tx.ledgerEntry.create({
        data: {
          walletId: w.id,
          entryType: 'debit',
          amount,
          currency: w.currency,
          refType: 'withdrawal',
          refId: intent.id,
          intentId: intent.id,
          balanceAfter: w.balance,
          memo: `Withdrawal via ${fiatMethod}`,
        },
      })
      await tx.walletTransaction.create({
        data: {
          userId,
          walletId: w.id,
          type: 'withdraw',
          amount,
          currency: w.currency,
          status: 'completed',
          description: `Withdrew ${amount} ${currency} via ${fiatMethod}`,
          intentId: intent.id,
          blockchainHash: providerRef,
          ledgerEntryId: ledgerEntry.id,
        },
      })
      await tx.withdrawalIntent.update({
        where: { paymentIntentId: intent.id },
        data: {
          status: 'confirmed',
          tokensBurned: amount,
          providerPayoutId: payoutId,
        },
      })
      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: {
          status: 'confirmed',
          blockchainHash: providerRef,
          providerTransactionId: payoutId,
        },
      })

      const result: WithdrawalResult = {
        intentId: intent.id,
        status: 'confirmed',
        amount,
        currency,
        providerRef,
        payoutId,
        payoutStatus,
        balanceAfter: w.balance,
      }

      await eventBus.append(tx, {
        eventType: 'WithdrawalCompleted',
        aggregateType: 'Wallet',
        aggregateId: w.id,
        actorId: actorId ?? userId,
        payload: {
          userId,
          walletId: w.id,
          amount,
          currency,
          paymentIntentId: intent.id,
          providerRef,
          payoutId,
          payoutStatus,
          fiatMethod,
          balanceAfter: w.balance,
        },
        metadata: { idempotencyKey, operation: 'withdraw' },
      })

      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: { status: 'finalized' },
      })
      await this.completeIdempotency(tx, idempotencyKey, result)
      return result
    })
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Transfer (internal twin-token movement, e.g. subscription payment)
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Transfer twin tokens from one user's wallet to another's. Reserves funds on
   * the sender (free→locked), calls `provider.transfer`, debits the sender's
   * locked balance, credits the recipient's free balance, writes a
   * `LedgerEntry` on each wallet, emits `TransferCompleted`. Idempotent on
   * `idempotencyKey`. Used by the subscription engine to pay owners.
   */
  async transfer(
    fromUserId: string,
    toUserId: string,
    amount: number,
    currency: string,
    purpose: string,
    idempotencyKey: string,
    actorId?: string,
  ): Promise<TransferResult> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new PaymentError('Transfer amount must be a positive number.', {
        code: 'INVALID_AMOUNT',
        statusCode: 400,
        details: { amount },
      })
    }
    if (fromUserId === toUserId) {
      throw new PaymentError('Cannot transfer to the same user.', {
        code: 'INVALID_TRANSFER',
        statusCode: 400,
        details: { fromUserId, toUserId },
      })
    }

    // Ensure both wallets are provisioned (external provider calls).
    const fromWallet = await this.ensureWallet(fromUserId, currency)
    const toWallet = await this.ensureWallet(toUserId, currency)

    // Phase 1 — reserve on sender + create intent.
    const phase1 = await db.$transaction(async (tx) => {
      const idem = await this.checkIdempotency<TransferResult>(
        tx,
        idempotencyKey,
        'transfer',
        actorId ?? fromUserId,
      )
      if (idem.cached !== null) {
        return {
          cached: idem.cached,
          intent: null,
          fromWallet: null,
          toWallet: null,
        }
      }
      const fw = await tx.wallet.findUniqueOrThrow({ where: { id: fromWallet.id } })
      const tw = await tx.wallet.findUniqueOrThrow({ where: { id: toWallet.id } })
      if (!fw.providerWalletId || !tw.providerWalletId) {
        await this.failIdempotency(tx, idempotencyKey)
        throw new PaymentError('Both wallets must be provisioned at the provider.', {
          code: 'WALLET_NOT_PROVISIONED',
          statusCode: 409,
          details: { fromWalletId: fw.id, toWalletId: tw.id },
        })
      }
      if (fw.balance < amount) {
        await this.failIdempotency(tx, idempotencyKey)
        throw new InsufficientFundsError(
          `Insufficient free balance for transfer: have ${fw.balance} ${currency}, need ${amount}.`,
          {
            userId: fromUserId,
            currency,
            available: fw.balance,
            locked: fw.lockedBalance,
            requested: amount,
          },
        )
      }

      const newFromBalance = fw.balance - amount
      const newFromLocked = fw.lockedBalance + amount
      await tx.wallet.update({
        where: { id: fw.id },
        data: { balance: newFromBalance, lockedBalance: newFromLocked },
      })
      const reserveLedger = await tx.ledgerEntry.create({
        data: {
          walletId: fw.id,
          entryType: 'debit',
          amount,
          currency: fw.currency,
          refType: 'reserve',
          balanceAfter: newFromBalance,
          memo: `Reserve for ${purpose} transfer`,
        },
      })
      await tx.walletTransaction.create({
        data: {
          userId: fromUserId,
          walletId: fw.id,
          type: 'reserve',
          amount,
          currency: fw.currency,
          status: 'reserved',
          description: `Reserved ${amount} ${currency} for ${purpose}`,
          ledgerEntryId: reserveLedger.id,
        },
      })

      const intent = await tx.paymentIntent.create({
        data: {
          userId: fromUserId,
          intentType: 'subscription',
          status: 'reserved',
          amount,
          currency,
          idempotencyKey,
          metadata: JSON.stringify({ purpose, toUserId }),
        },
      })
      const transferRec = await tx.transferIntent.create({
        data: {
          paymentIntentId: intent.id,
          fromWalletId: fw.id,
          toWalletId: tw.id,
          amount,
          currency,
          purpose,
          status: 'reserved',
        },
      })
      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: { transferId: transferRec.id, status: 'validated' },
      })
      return {
        cached: null as TransferResult | null,
        intent,
        fromWallet: fw,
        toWallet: tw,
      }
    })

    if (phase1.cached) return phase1.cached

    const intent = phase1.intent!
    const fw = phase1.fromWallet!
    const tw = phase1.toWallet!
    const provider = await this.getProvider()

    // Phase 2 — provider transfer.
    let providerRef: string
    let providerTransferId: string
    try {
      const res = await provider.transfer(
        fw.providerWalletId!,
        tw.providerWalletId!,
        amount,
        currency,
        purpose,
      )
      if (res.status === 'failed') {
        throw new PaymentError('Provider transfer failed.', {
          code: 'TRANSFER_FAILED',
          statusCode: 502,
          details: { transferId: res.transferId, providerRef: res.txHash },
        })
      }
      providerRef = res.txHash
      providerTransferId = res.transferId
    } catch (err) {
      await this.compensate(intent.id, idempotencyKey, err)
      throw err instanceof PaymentError
        ? err
        : new PaymentError('Transfer failed at provider.', {
            code: 'TRANSFER_PROVIDER_ERROR',
            statusCode: 502,
            details: {
              originalError: err instanceof Error ? err.message : String(err),
            },
          })
    }

    // Phase 3 — finalize: debit sender locked, credit recipient free.
    return db.$transaction(async (tx) => {
      const fwNow = await tx.wallet.findUniqueOrThrow({ where: { id: fw.id } })
      const twNow = await tx.wallet.findUniqueOrThrow({ where: { id: tw.id } })

      // Sender: funds leave the locked bucket.
      const senderLockedAfter = fwNow.lockedBalance - amount
      await tx.wallet.update({
        where: { id: fwNow.id },
        data: { lockedBalance: senderLockedAfter },
      })
      const senderLedger = await tx.ledgerEntry.create({
        data: {
          walletId: fwNow.id,
          entryType: 'debit',
          amount,
          currency: fwNow.currency,
          refType: purpose,
          refId: intent.id,
          intentId: intent.id,
          balanceAfter: fwNow.balance,
          memo: `Transfer to ${toUserId} (${purpose})`,
        },
      })
      await tx.walletTransaction.create({
        data: {
          userId: fromUserId,
          walletId: fwNow.id,
          type: purpose,
          amount,
          currency: fwNow.currency,
          status: 'completed',
          description: `Transferred ${amount} ${currency} for ${purpose}`,
          intentId: intent.id,
          blockchainHash: providerRef,
          ledgerEntryId: senderLedger.id,
        },
      })

      // Recipient: funds arrive in the free bucket.
      const recipientBalanceAfter = twNow.balance + amount
      await tx.wallet.update({
        where: { id: twNow.id },
        data: { balance: recipientBalanceAfter },
      })
      const recipientLedger = await tx.ledgerEntry.create({
        data: {
          walletId: twNow.id,
          entryType: 'credit',
          amount,
          currency: twNow.currency,
          refType: purpose,
          refId: intent.id,
          intentId: intent.id,
          balanceAfter: recipientBalanceAfter,
          memo: `Transfer from ${fromUserId} (${purpose})`,
        },
      })
      await tx.walletTransaction.create({
        data: {
          userId: toUserId,
          walletId: twNow.id,
          type: purpose,
          amount,
          currency: twNow.currency,
          status: 'completed',
          description: `Received ${amount} ${currency} for ${purpose}`,
          intentId: intent.id,
          blockchainHash: providerRef,
          ledgerEntryId: recipientLedger.id,
        },
      })

      await tx.transferIntent.update({
        where: { paymentIntentId: intent.id },
        data: { status: 'confirmed', providerTransferId },
      })
      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: {
          status: 'confirmed',
          blockchainHash: providerRef,
          providerTransferId,
        },
      })

      const result: TransferResult = {
        intentId: intent.id,
        status: 'confirmed',
        amount,
        currency,
        purpose,
        providerRef,
        fromBalanceAfter: fwNow.balance,
        toBalanceAfter: recipientBalanceAfter,
      }

      await eventBus.append(tx, {
        eventType: 'TransferCompleted',
        aggregateType: 'Wallet',
        aggregateId: fwNow.id,
        actorId: actorId ?? fromUserId,
        payload: {
          intentId: intent.id,
          fromUserId,
          toUserId,
          fromWalletId: fwNow.id,
          toWalletId: twNow.id,
          amount,
          currency,
          purpose,
          providerRef,
          fromBalanceAfter: fwNow.balance,
          toBalanceAfter: recipientBalanceAfter,
        },
        metadata: { idempotencyKey, operation: 'transfer' },
      })

      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: { status: 'finalized' },
      })
      await this.completeIdempotency(tx, idempotencyKey, result)
      return result
    })
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Lock / Release / Upkeep (single-transaction, no provider calls)
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Move `amount` from free balance to locked balance (escrow / reserve).
   * Idempotent on a derived key `lock:<userId>:<currency>:<purpose>:<refId>`.
   * Emits `FundsLocked`. Throws `InsufficientFundsError` if the free balance
   * cannot cover the amount.
   */
  async lockFunds(
    userId: string,
    amount: number,
    currency: string,
    purpose: string,
    refId: string,
  ): Promise<LockFundsResult> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new PaymentError('Lock amount must be a positive number.', {
        code: 'INVALID_AMOUNT',
        statusCode: 400,
        details: { amount },
      })
    }
    const idempotencyKey = `lock:${userId}:${currency}:${purpose}:${refId}`
    return db.$transaction(async (tx) => {
      const idem = await this.checkIdempotency<LockFundsResult>(
        tx,
        idempotencyKey,
        'lock',
        userId,
      )
      if (idem.cached !== null) return idem.cached

      const wallet = await tx.wallet.findUnique({
        where: { userId_currency: { userId, currency } },
      })
      if (!wallet) {
        await this.failIdempotency(tx, idempotencyKey)
        throw new PaymentError('Wallet not found.', {
          code: 'WALLET_NOT_FOUND',
          statusCode: 404,
          details: { userId, currency },
        })
      }
      if (wallet.balance < amount) {
        await this.failIdempotency(tx, idempotencyKey)
        throw new InsufficientFundsError(
          `Insufficient free balance to lock: have ${wallet.balance} ${currency}, need ${amount}.`,
          {
            userId,
            currency,
            available: wallet.balance,
            locked: wallet.lockedBalance,
            requested: amount,
          },
        )
      }

      const newBalance = wallet.balance - amount
      const newLocked = wallet.lockedBalance + amount
      await tx.wallet.update({
        where: { id: wallet.id },
        data: { balance: newBalance, lockedBalance: newLocked },
      })
      const ledgerEntry = await tx.ledgerEntry.create({
        data: {
          walletId: wallet.id,
          entryType: 'debit',
          amount,
          currency: wallet.currency,
          refType: 'reserve',
          refId,
          balanceAfter: newBalance,
          memo: `Lock funds for ${purpose}`,
        },
      })
      await tx.walletTransaction.create({
        data: {
          userId,
          walletId: wallet.id,
          type: 'reserve',
          amount,
          currency: wallet.currency,
          status: 'completed',
          description: `Locked ${amount} ${currency} for ${purpose}`,
          ledgerEntryId: ledgerEntry.id,
        },
      })

      const result: LockFundsResult = {
        walletId: wallet.id,
        balanceAfter: newBalance,
        lockedBalanceAfter: newLocked,
        ledgerEntryId: ledgerEntry.id,
      }

      await eventBus.append(tx, {
        eventType: 'FundsLocked',
        aggregateType: 'Wallet',
        aggregateId: wallet.id,
        actorId: userId,
        payload: {
          walletId: wallet.id,
          amount,
          currency: wallet.currency,
          purpose,
          refId,
          balanceAfter: newBalance,
          lockedBalanceAfter: newLocked,
        },
        metadata: { idempotencyKey, operation: 'lock' },
      })

      await this.completeIdempotency(tx, idempotencyKey, result)
      return result
    })
  }

  /**
   * Move `amount` from locked balance back to free balance (release reserve).
   * Idempotent on a derived key `release:<userId>:<currency>:<purpose>:<refId>`.
   * Emits `FundsReleased`. Throws `InsufficientFundsError` if the locked
   * balance cannot cover the amount.
   */
  async releaseFunds(
    userId: string,
    amount: number,
    currency: string,
    purpose: string,
    refId: string,
  ): Promise<ReleaseFundsResult> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new PaymentError('Release amount must be a positive number.', {
        code: 'INVALID_AMOUNT',
        statusCode: 400,
        details: { amount },
      })
    }
    const idempotencyKey = `release:${userId}:${currency}:${purpose}:${refId}`
    return db.$transaction(async (tx) => {
      const idem = await this.checkIdempotency<ReleaseFundsResult>(
        tx,
        idempotencyKey,
        'release',
        userId,
      )
      if (idem.cached !== null) return idem.cached

      const wallet = await tx.wallet.findUnique({
        where: { userId_currency: { userId, currency } },
      })
      if (!wallet) {
        await this.failIdempotency(tx, idempotencyKey)
        throw new PaymentError('Wallet not found.', {
          code: 'WALLET_NOT_FOUND',
          statusCode: 404,
          details: { userId, currency },
        })
      }
      if (wallet.lockedBalance < amount) {
        await this.failIdempotency(tx, idempotencyKey)
        throw new InsufficientFundsError(
          `Insufficient locked balance to release: have ${wallet.lockedBalance} ${currency}, need ${amount}.`,
          {
            userId,
            currency,
            available: wallet.balance,
            locked: wallet.lockedBalance,
            requested: amount,
          },
        )
      }

      const newLocked = wallet.lockedBalance - amount
      const newBalance = wallet.balance + amount
      await tx.wallet.update({
        where: { id: wallet.id },
        data: { balance: newBalance, lockedBalance: newLocked },
      })
      const ledgerEntry = await tx.ledgerEntry.create({
        data: {
          walletId: wallet.id,
          entryType: 'credit',
          amount,
          currency: wallet.currency,
          refType: 'reserve',
          refId,
          balanceAfter: newBalance,
          memo: `Release funds from ${purpose}`,
        },
      })
      await tx.walletTransaction.create({
        data: {
          userId,
          walletId: wallet.id,
          type: 'refund',
          amount,
          currency: wallet.currency,
          status: 'completed',
          description: `Released ${amount} ${currency} from ${purpose}`,
          ledgerEntryId: ledgerEntry.id,
        },
      })

      const result: ReleaseFundsResult = {
        walletId: wallet.id,
        balanceAfter: newBalance,
        lockedBalanceAfter: newLocked,
        ledgerEntryId: ledgerEntry.id,
      }

      await eventBus.append(tx, {
        eventType: 'FundsReleased',
        aggregateType: 'Wallet',
        aggregateId: wallet.id,
        actorId: userId,
        payload: {
          walletId: wallet.id,
          amount,
          currency: wallet.currency,
          purpose,
          refId,
          balanceAfter: newBalance,
          lockedBalanceAfter: newLocked,
        },
        metadata: { idempotencyKey, operation: 'release' },
      })

      await this.completeIdempotency(tx, idempotencyKey, result)
      return result
    })
  }

  /**
   * Credit withdrawable upkeep to a user's wallet (free balance). Used by the
   * subscription engine to release the withdrawable portion of a subscription
   * payment to the profile owner. Idempotent on
   * `upkeep:<userId>:<currency>:<refId>`. Emits `UpkeepCredited`.
   */
  async creditUpkeep(
    userId: string,
    amount: number,
    currency: string,
    refId: string,
  ): Promise<CreditUpkeepResult> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new PaymentError('Upkeep credit amount must be a positive number.', {
        code: 'INVALID_AMOUNT',
        statusCode: 400,
        details: { amount },
      })
    }
    const idempotencyKey = `upkeep:${userId}:${currency}:${refId}`
    return db.$transaction(async (tx) => {
      const idem = await this.checkIdempotency<CreditUpkeepResult>(
        tx,
        idempotencyKey,
        'credit_upkeep',
        userId,
      )
      if (idem.cached !== null) return idem.cached

      const wallet = await tx.wallet.findUnique({
        where: { userId_currency: { userId, currency } },
      })
      if (!wallet) {
        await this.failIdempotency(tx, idempotencyKey)
        throw new PaymentError('Wallet not found.', {
          code: 'WALLET_NOT_FOUND',
          statusCode: 404,
          details: { userId, currency },
        })
      }

      const newBalance = wallet.balance + amount
      await tx.wallet.update({
        where: { id: wallet.id },
        data: { balance: newBalance },
      })
      const ledgerEntry = await tx.ledgerEntry.create({
        data: {
          walletId: wallet.id,
          entryType: 'credit',
          amount,
          currency: wallet.currency,
          refType: 'upkeep',
          refId,
          balanceAfter: newBalance,
          memo: 'Upkeep credit',
        },
      })
      await tx.walletTransaction.create({
        data: {
          userId,
          walletId: wallet.id,
          type: 'upkeep',
          amount,
          currency: wallet.currency,
          status: 'completed',
          description: `Upkeep credit ${amount} ${currency}`,
          ledgerEntryId: ledgerEntry.id,
        },
      })

      const result: CreditUpkeepResult = {
        walletId: wallet.id,
        balanceAfter: newBalance,
        ledgerEntryId: ledgerEntry.id,
      }

      await eventBus.append(tx, {
        eventType: 'UpkeepCredited',
        aggregateType: 'Wallet',
        aggregateId: wallet.id,
        actorId: userId,
        payload: {
          userId,
          walletId: wallet.id,
          amount,
          currency: wallet.currency,
          refId,
          balanceAfter: newBalance,
        },
        metadata: { idempotencyKey, operation: 'credit_upkeep' },
      })

      await this.completeIdempotency(tx, idempotencyKey, result)
      return result
    })
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Reads (admin / explorer)
  // ───────────────────────────────────────────────────────────────────────────

  /** Paginated audit read of a wallet's immutable ledger entries (newest first). */
  async getLedgerEntries(
    walletId: string,
    opts: LedgerListOptions = {},
  ): Promise<PaginatedResult<LedgerEntry>> {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200)
    const items = await db.ledgerEntry.findMany({
      where: {
        walletId,
        ...(opts.refType ? { refType: opts.refType } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      ...(opts.cursor
        ? { cursor: { id: opts.cursor }, skip: 1 }
        : {}),
    })
    const hasMore = items.length > limit
    const slice = hasMore ? items.slice(0, limit) : items
    return {
      items: slice,
      nextCursor: hasMore
        ? slice[slice.length - 1]?.id ?? null
        : null,
    }
  }

  /** Fetch a single payment intent with its sub-intent relations. */
  async getPaymentIntent(
    id: string,
  ): Promise<PaymentIntentWithRelations | null> {
    return db.paymentIntent.findUnique({
      where: { id },
      include: { deposit: true, withdrawal: true, transfer: true },
    })
  }

  /** Paginated list of a user's payment intents (newest first). */
  async listPaymentIntents(
    userId: string,
    opts: IntentListOptions = {},
  ): Promise<PaginatedResult<PaymentIntentWithRelations>> {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200)
    const items = await db.paymentIntent.findMany({
      where: {
        userId,
        ...(opts.intentType ? { intentType: opts.intentType } : {}),
        ...(opts.status ? { status: opts.status } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      ...(opts.cursor
        ? { cursor: { id: opts.cursor }, skip: 1 }
        : {}),
      include: { deposit: true, withdrawal: true, transfer: true },
    })
    const hasMore = items.length > limit
    const slice = hasMore ? items.slice(0, limit) : items
    return {
      items: slice,
      nextCursor: hasMore
        ? slice[slice.length - 1]?.id ?? null
        : null,
    }
  }
}

/** Singleton — the ONLY wallet entry point business code should use. */
export const walletService = new WalletService()
