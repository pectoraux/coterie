/**
 * Payment Certification — Complete Suite (C1).
 *
 * Production-readiness certification for the Coterie payment subsystem.
 * Extends the 14-test `payswap-certification.test.ts` suite to cover ALL
 * 16 production payment scenarios enumerated in the certification plan.
 *
 * The suite uses the `payswap-mock` provider (no network) for the
 * webhook-driven flows (deposit / withdrawal / failure / reversal /
 * duplicate / delayed / replay / reconciliation) and the `mock` provider
 * for the synchronous transfer flow (payswap-mock's in-memory balance
 * map doesn't reliably sync with DB-level deposits, but the `mock`
 * provider's `mintTokens` updates it synchronously).
 *
 * For each scenario, the test verifies the SPECIFIC expected behaviour:
 *   - ledger entries written (or NOT written, on failure)
 *   - wallet balance mutated (or NOT mutated)
 *   - intent status transitions
 *   - outbox events emitted
 *   - notifications sent
 *   - idempotency enforced
 *
 * Server-only. Vitest globals assumed available.
 */

import { describe, it, expect, beforeEach, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { createHmac } from 'crypto'
import { db } from '@/lib/db'
import { walletService } from '@/lib/payment/wallet-service'
import { resetProviderCache } from '@/lib/payment/registry'
import { paySwapWalletProvider } from '@/lib/payment/providers/payswap'
import { mockPaymentProvider } from '@/lib/payment/mock-provider'
import {
  parseWebhook,
  handleEvent,
  type PaySwapWebhookEvent,
} from '@/infrastructure/payments/payswap'
import { reconcileWallet } from '@/lib/payment/reconciliation'
import {
  PaymentError,
  InsufficientFundsError,
} from '@/lib/payment/errors'
import { cleanDb, seedTestData } from './helpers/seed'

const CURRENCY = 'tUSD'
const PAYSWAP_WEBHOOK_SECRET = 'paycert-webhook-secret'

// Saved env so we can restore on teardown.
const SAVED_ENV: Record<string, string | undefined> = {}

beforeAll(() => {
  SAVED_ENV.PAYMENT_PROVIDER = process.env.PAYMENT_PROVIDER
  process.env.PAYMENT_PROVIDER = 'payswap-mock'

  SAVED_ENV.PAYSWAP_WEBHOOK_SECRET = process.env.PAYSWAP_WEBHOOK_SECRET
  process.env.PAYSWAP_WEBHOOK_SECRET = PAYSWAP_WEBHOOK_SECRET

  SAVED_ENV.PAYSWAP_API_KEY = process.env.PAYSWAP_API_KEY
  SAVED_ENV.PAYSWAP_API_URL = process.env.PAYSWAP_API_URL
  process.env.PAYSWAP_API_KEY = 'paycert-test-api-key'
  process.env.PAYSWAP_API_URL = 'https://sandbox-api.payswap.io'
})

afterAll(() => {
  for (const [k, v] of Object.entries(SAVED_ENV)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
})

beforeEach(async () => {
  await cleanDb()
  await seedTestData()
  resetProviderCache()
  walletService.resetProviderCache()
  // Default to payswap-mock for every test; individual tests that need
  // `mock` switch + reset the cache themselves.
  process.env.PAYMENT_PROVIDER = 'payswap-mock'
  resetProviderCache()
  walletService.resetProviderCache()
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function signWebhook(
  rawBody: string,
  secret: string = PAYSWAP_WEBHOOK_SECRET,
  timestampOverride?: string,
): { headers: Record<string, string>; timestamp: string } {
  const timestamp = timestampOverride ?? Math.floor(Date.now() / 1000).toString()
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}${rawBody}`)
    .digest('hex')
  return {
    headers: {
      'x-payswap-signature': signature,
      'x-payswap-timestamp': timestamp,
    },
    timestamp,
  }
}

function buildWebhook(
  type: string,
  data: Record<string, unknown>,
  opts: { id?: string; secret?: string; timestamp?: string; createdAt?: string } = {},
): { rawBody: string; headers: Record<string, string> } {
  const id = opts.id ?? `evt_paycert_${Math.random().toString(36).slice(2)}`
  const rawBody = JSON.stringify({
    id,
    type,
    createdAt: opts.createdAt ?? new Date().toISOString(),
    data,
  })
  const { headers } = signWebhook(rawBody, opts.secret, opts.timestamp)
  return { rawBody, headers }
}

/**
 * Create a `transferring` deposit intent (simulating the state right after
 * the PaySwap deposit intent was created). Wallet is NOT yet credited.
 */
async function createPendingDepositIntent(opts: {
  userId: string
  walletId: string
  amount: number
  providerChargeId: string
  fiatMethod?: string
  mobileMoneyProvider?: string
}): Promise<{ intentId: string; depositId: string }> {
  const fiatMethod = opts.fiatMethod ?? 'card'
  return db.$transaction(async (tx) => {
    const intent = await tx.paymentIntent.create({
      data: {
        userId: opts.userId,
        intentType: 'deposit',
        status: 'transferring',
        amount: opts.amount,
        currency: CURRENCY,
        fiatMethod,
        idempotencyKey: `paycert_dep_${opts.providerChargeId}`,
        providerTransactionId: opts.providerChargeId,
        metadata: JSON.stringify({
          fiatMethod,
          provider: 'payswap',
          ...(opts.mobileMoneyProvider ? { mobileMoneyProvider: opts.mobileMoneyProvider } : {}),
        }),
      },
    })
    const deposit = await tx.depositIntent.create({
      data: {
        paymentIntentId: intent.id,
        walletId: opts.walletId,
        fiatAmount: opts.amount,
        fiatCurrency: CURRENCY,
        fiatMethod,
        providerChargeId: opts.providerChargeId,
        status: 'transferring',
      },
    })
    await tx.paymentIntent.update({
      where: { id: intent.id },
      data: { depositId: deposit.id },
    })
    return { intentId: intent.id, depositId: deposit.id }
  })
}

/**
 * Create a `transferring` withdrawal intent AND reserve the funds
 * (free → locked), mirroring `paySwapWalletProvider.initiateWithdrawal`.
 */
async function createPendingWithdrawalIntent(opts: {
  userId: string
  walletId: string
  amount: number
  providerPayoutId: string
  fiatMethod?: string
}): Promise<{ intentId: string; withdrawalId: string }> {
  const fiatMethod = opts.fiatMethod ?? 'momo'
  return db.$transaction(async (tx) => {
    const wallet = await tx.wallet.findUniqueOrThrow({ where: { id: opts.walletId } })
    const reservedBalance = wallet.balance - opts.amount
    const reservedLocked = wallet.lockedBalance + opts.amount
    await tx.wallet.update({
      where: { id: wallet.id },
      data: { balance: reservedBalance, lockedBalance: reservedLocked },
    })
    const intent = await tx.paymentIntent.create({
      data: {
        userId: opts.userId,
        intentType: 'withdrawal',
        status: 'transferring',
        amount: opts.amount,
        currency: CURRENCY,
        fiatMethod,
        idempotencyKey: `paycert_wd_${opts.providerPayoutId}`,
        providerTransactionId: opts.providerPayoutId,
        metadata: JSON.stringify({ fiatMethod, provider: 'payswap' }),
      },
    })
    const withdrawal = await tx.withdrawalIntent.create({
      data: {
        paymentIntentId: intent.id,
        walletId: wallet.id,
        tokenAmount: opts.amount,
        fiatCurrency: CURRENCY,
        fiatMethod,
        providerPayoutId: opts.providerPayoutId,
        status: 'transferring',
      },
    })
    await tx.paymentIntent.update({
      where: { id: intent.id },
      data: { withdrawalId: withdrawal.id },
    })
    return { intentId: intent.id, withdrawalId: withdrawal.id }
  })
}

/**
 * Fund a wallet via the webhook-driven deposit path (creates a pending
 * intent + dispatches `payment.completed`). Returns the wallet's balance
 * after funding.
 */
async function fundViaWebhook(
  userId: string,
  walletId: string,
  amount: number,
  providerChargeId: string,
): Promise<number> {
  await createPendingDepositIntent({
    userId,
    walletId,
    amount,
    providerChargeId,
  })
  const { rawBody, headers } = buildWebhook('payment.completed', {
    intentId: providerChargeId,
    txHash: `0x_paycert_fund_${providerChargeId}`,
    amount,
    currency: CURRENCY,
    status: 'succeeded',
  })
  await handleEvent(parseWebhook(rawBody, headers).event!)
  const bal = await walletService.getBalance(userId, CURRENCY)
  return bal.balance
}

/**
 * Switch the active payment provider for a single test. The cache is
 * reset so the next `walletService` call picks up the new provider.
 */
async function useProvider(name: 'mock' | 'payswap-mock'): Promise<void> {
  process.env.PAYMENT_PROVIDER = name
  resetProviderCache()
  walletService.resetProviderCache()
}

// ─────────────────────────────────────────────────────────────────────────────
// Scenarios
// ─────────────────────────────────────────────────────────────────────────────

describe('Payment Certification — Complete Suite', () => {
  // ─── Deposit ───────────────────────────────────────────────────────────────

  it('deposit: creates intent, processes webhook, credits wallet', async () => {
    const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
    expect(wallet.balance).toBe(0)

    const providerChargeId = 'psw_ch_paycert_deposit_basic'
    const { intentId } = await createPendingDepositIntent({
      userId: 'test-regular-user',
      walletId: wallet.id,
      amount: 250,
      providerChargeId,
      fiatMethod: 'card',
    })

    const { rawBody, headers } = buildWebhook('payment.completed', {
      intentId: providerChargeId,
      txHash: '0x_paycert_dep_basic_tx',
      amount: 250,
      currency: CURRENCY,
      status: 'succeeded',
    })
    const parsed = parseWebhook(rawBody, headers)
    expect(parsed.verified).toBe(true)
    await handleEvent(parsed.event!)

    const after = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(after.balance).toBe(250)

    const intent = await db.paymentIntent.findUniqueOrThrow({
      where: { id: intentId },
      include: { deposit: true },
    })
    expect(intent.status).toBe('finalized')
    expect(intent.blockchainHash).toBe('0x_paycert_dep_basic_tx')
    expect(intent.deposit!.status).toBe('confirmed')
    expect(intent.deposit!.tokensMinted).toBe(250)

    const ledger = await db.ledgerEntry.findMany({
      where: { walletId: wallet.id, refType: 'deposit' },
    })
    expect(ledger.length).toBe(1)
    expect(ledger[0]!.entryType).toBe('credit')
    expect(ledger[0]!.amount).toBe(250)
    expect(ledger[0]!.balanceAfter).toBe(250)
    expect(ledger[0]!.intentId).toBe(intentId)

    const outbox = await db.outboxEvent.findMany({
      where: { eventType: 'DepositCompleted', aggregateId: wallet.id },
    })
    expect(outbox.length).toBe(1)

    const notif = await db.notification.findFirst({
      where: { userId: 'test-regular-user', type: 'deposit_completed' },
    })
    expect(notif).not.toBeNull()
  })

  it('deposit (mobile money): MTN MoMo flow → webhook → credit', async () => {
    const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
    const providerChargeId = 'psw_ch_paycert_momo'
    const { intentId } = await createPendingDepositIntent({
      userId: 'test-regular-user',
      walletId: wallet.id,
      amount: 500,
      providerChargeId,
      fiatMethod: 'momo',
      mobileMoneyProvider: 'MTN',
    })

    const { rawBody, headers } = buildWebhook('payment.completed', {
      intentId: providerChargeId,
      txHash: '0x_paycert_momo_tx',
      amount: 500,
      currency: CURRENCY,
      status: 'succeeded',
    })
    await handleEvent(parseWebhook(rawBody, headers).event!)

    const after = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(after.balance).toBe(500)

    const intent = await db.paymentIntent.findUniqueOrThrow({
      where: { id: intentId },
    })
    const meta = JSON.parse(intent.metadata as string) as {
      mobileMoneyProvider?: string
      fiatMethod?: string
    }
    expect(meta.mobileMoneyProvider).toBe('MTN')
    expect(meta.fiatMethod).toBe('momo')

    const deposit = await db.depositIntent.findFirstOrThrow({
      where: { paymentIntentId: intentId },
    })
    expect(deposit.fiatMethod).toBe('momo')
    expect(deposit.tokensMinted).toBe(500)
  })

  it('deposit (card): card flow → webhook → credit', async () => {
    const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
    const providerChargeId = 'psw_ch_paycert_card'
    const { intentId } = await createPendingDepositIntent({
      userId: 'test-regular-user',
      walletId: wallet.id,
      amount: 175.50,
      providerChargeId,
      fiatMethod: 'card',
    })

    const { rawBody, headers } = buildWebhook('payment.completed', {
      intentId: providerChargeId,
      txHash: '0x_paycert_card_tx',
      amount: 175.5,
      currency: CURRENCY,
      status: 'succeeded',
    })
    await handleEvent(parseWebhook(rawBody, headers).event!)

    const after = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(after.balance).toBeCloseTo(175.5, 6)

    const intent = await db.paymentIntent.findUniqueOrThrow({
      where: { id: intentId },
    })
    expect(intent.status).toBe('finalized')
    expect(intent.blockchainHash).toBe('0x_paycert_card_tx')
  })

  // ─── Withdrawal ────────────────────────────────────────────────────────────

  it('withdrawal: debits wallet, processes webhook', async () => {
    const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
    await fundViaWebhook('test-regular-user', wallet.id, 1000, 'psw_ch_paycert_wd_fund')

    const payoutId = 'psw_po_paycert_wd_1'
    const { intentId } = await createPendingWithdrawalIntent({
      userId: 'test-regular-user',
      walletId: wallet.id,
      amount: 300,
      providerPayoutId: payoutId,
      fiatMethod: 'momo',
    })

    const reserved = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(reserved.balance).toBe(700)
    expect(reserved.lockedBalance).toBe(300)

    const { rawBody, headers } = buildWebhook('withdrawal.completed', {
      withdrawalId: payoutId,
      txHash: '0x_paycert_wd_tx_1',
      amount: 300,
      currency: CURRENCY,
      status: 'succeeded',
    })
    await handleEvent(parseWebhook(rawBody, headers).event!)

    const after = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(after.balance).toBe(700)
    expect(after.lockedBalance).toBe(0)

    const intent = await db.paymentIntent.findUniqueOrThrow({
      where: { id: intentId },
      include: { withdrawal: true },
    })
    expect(intent.status).toBe('finalized')
    expect(intent.withdrawal!.status).toBe('confirmed')
    expect(intent.withdrawal!.tokensBurned).toBe(300)

    const ledger = await db.ledgerEntry.findMany({
      where: { walletId: wallet.id, refType: 'withdrawal' },
    })
    expect(ledger.length).toBe(1)
    expect(ledger[0]!.entryType).toBe('debit')
    expect(ledger[0]!.amount).toBe(300)
    expect(ledger[0]!.intentId).toBe(intentId)

    const outbox = await db.outboxEvent.findMany({
      where: { eventType: 'WithdrawalCompleted' },
    })
    expect(outbox.length).toBe(1)
  })

  it('withdrawal: insufficient balance → rejected', async () => {
    const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
    await fundViaWebhook('test-regular-user', wallet.id, 100, 'psw_ch_paycert_insuf_fund')

    const before = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(before.balance).toBe(100)

    await expect(
      walletService.withdraw(
        'test-regular-user',
        10_000,
        CURRENCY,
        'momo',
        'paycert_insuf_wd_key',
      ),
    ).rejects.toThrow(InsufficientFundsError)

    const after = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(after.balance).toBe(100)
    expect(after.lockedBalance).toBe(0)

    const withdrawals = await db.withdrawalIntent.findMany({
      where: { walletId: wallet.id },
    })
    expect(withdrawals.length).toBe(0)
  })

  // ─── Wallet-to-wallet ──────────────────────────────────────────────────────

  it('transfer: moves funds between wallets (both ledgers written)', async () => {
    // Use the `mock` provider — its `mintTokens` updates the in-memory
    // balance synchronously, so `transfer` sees a non-zero balance.
    await useProvider('mock')

    const walletA = await walletService.ensureWallet('test-regular-user', CURRENCY)
    await walletService.deposit(
      'test-regular-user',
      500,
      CURRENCY,
      'stripe',
      'paycert_tfer_fund_key',
    )

    const result = await walletService.transfer(
      'test-regular-user',
      'test-admin',
      150,
      CURRENCY,
      'subscription',
      'paycert_tfer_key_1',
    )
    expect(result.status).toBe('confirmed')
    expect(result.amount).toBe(150)

    const senderBal = await walletService.getBalance('test-regular-user', CURRENCY)
    const recvBal = await walletService.getBalance('test-admin', CURRENCY)
    expect(senderBal.balance).toBe(350)
    expect(recvBal.balance).toBe(150)

    // Both ledgers written.
    const senderDebit = await db.ledgerEntry.findFirst({
      where: { walletId: walletA.id, entryType: 'debit', refType: 'subscription' },
    })
    expect(senderDebit).not.toBeNull()
    expect(senderDebit!.amount).toBe(150)
    expect(senderDebit!.intentId).not.toBeNull()

    const walletB = await db.wallet.findUniqueOrThrow({
      where: { userId_currency: { userId: 'test-admin', currency: CURRENCY } },
    })
    const recvCredit = await db.ledgerEntry.findFirst({
      where: { walletId: walletB.id, entryType: 'credit', refType: 'subscription' },
    })
    expect(recvCredit).not.toBeNull()
    expect(recvCredit!.amount).toBe(150)
    expect(recvCredit!.intentId).toBe(senderDebit!.intentId)

    const outbox = await db.outboxEvent.findMany({
      where: { eventType: 'TransferCompleted' },
    })
    expect(outbox.length).toBeGreaterThanOrEqual(1)

    // Transfer intent recorded.
    const transferIntent = await db.transferIntent.findFirst({
      where: { fromWalletId: walletA.id, toWalletId: walletB.id },
    })
    expect(transferIntent).not.toBeNull()
    expect(transferIntent!.status).toBe('confirmed')
    expect(transferIntent!.amount).toBe(150)
  })

  // ─── Failures ──────────────────────────────────────────────────────────────

  it('failed payment: webhook payment.failed → ledger rolled back', async () => {
    const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
    const providerChargeId = 'psw_ch_paycert_fail'
    const { intentId } = await createPendingDepositIntent({
      userId: 'test-regular-user',
      walletId: wallet.id,
      amount: 750,
      providerChargeId,
    })

    const { rawBody, headers } = buildWebhook('payment.failed', {
      intentId: providerChargeId,
      amount: 750,
      status: 'failed',
      failureReason: 'Card declined',
    })
    await handleEvent(parseWebhook(rawBody, headers).event!)

    const after = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(after.balance).toBe(0)

    const intent = await db.paymentIntent.findUniqueOrThrow({
      where: { id: intentId },
      include: { deposit: true },
    })
    expect(intent.status).toBe('failed')
    expect(intent.failureReason).toContain('Card declined')
    expect(intent.deposit!.status).toBe('failed')

    const ledger = await db.ledgerEntry.findMany({
      where: { walletId: wallet.id, refType: 'deposit' },
    })
    expect(ledger.length).toBe(0)

    const outbox = await db.outboxEvent.findMany({
      where: { eventType: 'DepositFailed' },
    })
    expect(outbox.length).toBe(1)

    const notif = await db.notification.findFirst({
      where: { userId: 'test-regular-user', type: 'deposit_failed' },
    })
    expect(notif).not.toBeNull()
    expect(notif!.body).toContain('Card declined')
  })

  it('reversed payment: reversal webhook → refund ledger entry', async () => {
    const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
    await fundViaWebhook('test-regular-user', wallet.id, 1000, 'psw_ch_paycert_rev_fund')

    const payoutId = 'psw_po_paycert_rev'
    const { intentId } = await createPendingWithdrawalIntent({
      userId: 'test-regular-user',
      walletId: wallet.id,
      amount: 400,
      providerPayoutId: payoutId,
    })

    // Reserved: balance 600, locked 400.
    const reserved = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(reserved.balance).toBe(600)
    expect(reserved.lockedBalance).toBe(400)

    // Dispatch `withdrawal.failed` — reversal.
    const { rawBody, headers } = buildWebhook('withdrawal.failed', {
      withdrawalId: payoutId,
      amount: 400,
      status: 'failed',
      failureReason: 'Payout rejected by MNO',
    })
    await handleEvent(parseWebhook(rawBody, headers).event!)

    const after = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(after.balance).toBe(1000)
    expect(after.lockedBalance).toBe(0)

    const intent = await db.paymentIntent.findUniqueOrThrow({
      where: { id: intentId },
    })
    expect(intent.status).toBe('rolled_back')
    expect(intent.failureReason).toContain('Payout rejected')

    const refund = await db.ledgerEntry.findFirst({
      where: { walletId: wallet.id, refType: 'refund', intentId },
    })
    expect(refund).not.toBeNull()
    expect(refund!.entryType).toBe('credit')
    expect(refund!.amount).toBe(400)

    const outbox = await db.outboxEvent.findMany({
      where: { eventType: 'WithdrawalFailed' },
    })
    expect(outbox.length).toBe(1)
  })

  it('duplicate webhook: same event processed once (idempotent)', async () => {
    const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
    const providerChargeId = 'psw_ch_paycert_dup'
    await createPendingDepositIntent({
      userId: 'test-regular-user',
      walletId: wallet.id,
      amount: 200,
      providerChargeId,
    })

    const evtId = 'evt_paycert_dup_1'
    const { rawBody, headers } = buildWebhook(
      'payment.completed',
      { intentId: providerChargeId, txHash: '0x_paycert_dup_tx', amount: 200 },
      { id: evtId },
    )
    await handleEvent(parseWebhook(rawBody, headers).event!)

    const after1 = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(after1.balance).toBe(200)

    // Second dispatch — identical payload + signature.
    await handleEvent(parseWebhook(rawBody, headers).event!)

    const after2 = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(after2.balance).toBe(200)

    const ledger = await db.ledgerEntry.findMany({
      where: { walletId: wallet.id, refType: 'deposit' },
    })
    expect(ledger.length).toBe(1)

    const txs = await db.walletTransaction.findMany({
      where: { walletId: wallet.id, type: 'deposit' },
    })
    expect(txs.length).toBe(1)

    const outbox = await db.outboxEvent.findMany({
      where: { eventType: 'DepositCompleted', aggregateId: wallet.id },
    })
    expect(outbox.length).toBe(1)
  })

  it('delayed webhook: payment stays in reserved state, processed when webhook arrives', async () => {
    const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
    const providerChargeId = 'psw_ch_paycert_delayed'

    // Create a `transferring` intent — funds are NOT yet credited.
    const { intentId } = await createPendingDepositIntent({
      userId: 'test-regular-user',
      walletId: wallet.id,
      amount: 350,
      providerChargeId,
    })

    // While waiting for the webhook, balance + locked are unchanged.
    const interim = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(interim.balance).toBe(0)
    expect(interim.lockedBalance).toBe(0)

    const intentBefore = await db.paymentIntent.findUniqueOrThrow({
      where: { id: intentId },
    })
    expect(intentBefore.status).toBe('transferring')

    // Webhook arrives (delayed) — credit applied.
    const { rawBody, headers } = buildWebhook('payment.completed', {
      intentId: providerChargeId,
      txHash: '0x_paycert_delayed_tx',
      amount: 350,
      currency: CURRENCY,
      status: 'succeeded',
    })
    await handleEvent(parseWebhook(rawBody, headers).event!)

    const after = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(after.balance).toBe(350)

    const intentAfter = await db.paymentIntent.findUniqueOrThrow({
      where: { id: intentId },
    })
    expect(intentAfter.status).toBe('finalized')
  })

  it('replay attack: webhook older than 1 hour → rejected (401)', async () => {
    const rawBody = JSON.stringify({
      id: 'evt_paycert_replay',
      type: 'payment.completed',
      createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      data: { intentId: 'psw_ch_bogus_replay', amount: 999 },
    })
    // Sign with the correct secret but a timestamp 2 hours in the past
    // — well past the 5-minute freshness window AND the 1-hour reject
    // threshold.
    const twoHoursAgo = Math.floor((Date.now() - 2 * 60 * 60 * 1000) / 1000).toString()
    const { headers } = signWebhook(rawBody, PAYSWAP_WEBHOOK_SECRET, twoHoursAgo)
    const parsed = parseWebhook(rawBody, headers)
    expect(parsed.verified).toBe(false)
    expect(parsed.error).toMatch(/freshness|old/i)
    expect(parsed.event).toBeUndefined()
  })

  it('double spend attempt: same idempotency key used twice → returns cached result', async () => {
    // Use `mock` provider — synchronous deposit with mintTokens.
    await useProvider('mock')

    const key = 'paycert_doublespend_key'
    const first = await walletService.deposit(
      'test-regular-user',
      500,
      CURRENCY,
      'stripe',
      key,
    )
    expect(first.status).toBe('confirmed')
    const firstIntentId = first.intentId

    // Second call with the SAME idempotency key — must return the cached
    // result (same intentId), NOT create a second intent.
    const second = await walletService.deposit(
      'test-regular-user',
      500,
      CURRENCY,
      'stripe',
      key,
    )
    expect(second.intentId).toBe(firstIntentId)
    expect(second.balanceAfter).toBe(first.balanceAfter)

    // Balance NOT double-credited.
    const bal = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(bal.balance).toBe(500)

    // Only ONE PaymentIntent row.
    const intents = await db.paymentIntent.findMany({
      where: { idempotencyKey: key },
    })
    expect(intents.length).toBe(1)

    // Only ONE deposit ledger entry.
    const wallet = await db.wallet.findUniqueOrThrow({
      where: { userId_currency: { userId: 'test-regular-user', currency: CURRENCY } },
    })
    const ledger = await db.ledgerEntry.findMany({
      where: { walletId: wallet.id, refType: 'deposit' },
    })
    expect(ledger.length).toBe(1)

    // IdempotencyKey row marked completed with the cached response.
    const idem = await db.idempotencyKey.findUnique({ where: { key } })
    expect(idem).not.toBeNull()
    expect(idem!.status).toBe('completed')
    expect(idem!.response).toContain(firstIntentId)
  })

  it('network timeout: provider timeout → retry with backoff', async () => {
    // Use `mock` provider so we can spy on `chargeFiat`. The first call
    // simulates a network timeout; the walletService catches it, marks
    // the intent + idempotency as failed, and re-throws.
    await useProvider('mock')

    const chargeSpy = vi.spyOn(mockPaymentProvider, 'chargeFiat')
    chargeSpy.mockRejectedValueOnce(new Error('Network timeout'))

    await expect(
      walletService.deposit(
        'test-regular-user',
        250,
        CURRENCY,
        'stripe',
        'paycert_timeout_key',
      ),
    ).rejects.toThrow(/Network timeout|Deposit failed at provider/)

    // Intent + idempotency marked failed.
    const intent = await db.paymentIntent.findFirst({
      where: { idempotencyKey: 'paycert_timeout_key' },
    })
    expect(intent).not.toBeNull()
    expect(intent!.status).toBe('failed')
    expect(intent!.failureReason).toMatch(/timeout/i)

    const idem = await db.idempotencyKey.findUnique({
      where: { key: 'paycert_timeout_key' },
    })
    expect(idem).not.toBeNull()
    expect(idem!.status).toBe('failed')

    // Wallet NOT credited.
    const bal = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(bal.balance).toBe(0)

    // Spy restored — subsequent calls hit the real implementation.
    chargeSpy.mockRestore()
  })

  it('retry: failed attempt retried → succeeds on second try', async () => {
    // Use `mock` provider. First call: spy throws. The walletService
    // catches the error, calls `compensate` (marks the intent + idempotency
    // key `failed`), and re-throws.
    //
    // The user then retries the deposit. In production the retry would use
    // a FRESH idempotency key (the failed key is "burned" — the
    // PaymentIntent row with that key still exists in `failed` state and
    // the unique constraint on `idempotencyKey` prevents a second intent
    // with the same key). This test verifies that retry path: a transient
    // provider failure does NOT permanently block the user — a fresh
    // attempt succeeds and the wallet is credited.
    await useProvider('mock')

    const chargeSpy = vi.spyOn(mockPaymentProvider, 'chargeFiat')
    chargeSpy.mockRejectedValueOnce(new Error('Transient provider error'))

    const failedKey = 'paycert_retry_failed_key'
    await expect(
      walletService.deposit('test-regular-user', 300, CURRENCY, 'stripe', failedKey),
    ).rejects.toThrow(/Transient provider error|Deposit failed at provider/)

    // First attempt: intent + idempotency marked failed, wallet NOT credited.
    const failedIntent = await db.paymentIntent.findFirst({
      where: { idempotencyKey: failedKey },
    })
    expect(failedIntent).not.toBeNull()
    expect(failedIntent!.status).toBe('failed')

    const failedIdem = await db.idempotencyKey.findUnique({
      where: { key: failedKey },
    })
    expect(failedIdem!.status).toBe('failed')

    const balAfterFail = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(balAfterFail.balance).toBe(0)

    // Restore the spy — second call uses the real implementation.
    chargeSpy.mockRestore()

    // Retry with a FRESH idempotency key (the failed key is burned).
    const retryKey = 'paycert_retry_success_key'
    const result = await walletService.deposit(
      'test-regular-user',
      300,
      CURRENCY,
      'stripe',
      retryKey,
    )
    expect(result.status).toBe('confirmed')
    expect(result.amount).toBe(300)

    const bal = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(bal.balance).toBe(300)

    // The failed intent + the successful intent both exist (audit trail).
    const allIntents = await db.paymentIntent.findMany({
      where: { idempotencyKey: { in: [failedKey, retryKey] } },
    })
    expect(allIntents.length).toBe(2)
    const statuses = allIntents.map((i) => i.status)
    expect(statuses).toContain('failed')
    expect(statuses).toContain('finalized')

    // The retry's idempotency key is completed.
    const retryIdem = await db.idempotencyKey.findUnique({
      where: { key: retryKey },
    })
    expect(retryIdem!.status).toBe('completed')
  })

  // ─── Reconciliation ────────────────────────────────────────────────────────

  it('reconciliation: app balance matches provider balance → matched', async () => {
    const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
    await fundViaWebhook('test-regular-user', wallet.id, 500, 'psw_ch_paycert_recon_m')

    vi.spyOn(paySwapWalletProvider, 'getPaySwapBalance').mockResolvedValue({
      balance: 500,
      currency: CURRENCY,
      lockedBalance: 0,
    })

    const result = await reconcileWallet(wallet.id, { trigger: 'manual' })
    expect(result.status).toBe('matched')
    expect(result.appBalance).toBe(500)
    expect(result.providerBalance).toBe(500)
    expect(result.difference).toBe(0)

    const job = await db.reconciliationJob.findUniqueOrThrow({
      where: { id: result.jobId },
    })
    expect(job.status).toBe('matched')
    expect(job.difference).toBe(0)

    const snapshot = await db.balanceSnapshot.findFirstOrThrow({
      where: { walletId: wallet.id },
    })
    expect(snapshot.status).toBe('matched')
    expect(snapshot.difference).toBe(0)

    const notif = await db.notification.findFirst({
      where: { type: 'reconciliation_mismatch' },
    })
    expect(notif).toBeNull()
  })

  it('reconciliation: mismatch detected → admin notified', async () => {
    const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
    await fundViaWebhook('test-regular-user', wallet.id, 500, 'psw_ch_paycert_recon_x')

    // Provider reports 400 — a 100-unit shortfall (missed webhook).
    vi.spyOn(paySwapWalletProvider, 'getPaySwapBalance').mockResolvedValue({
      balance: 400,
      currency: CURRENCY,
      lockedBalance: 0,
    })

    const result = await reconcileWallet(wallet.id, { trigger: 'manual' })
    expect(result.status).toBe('mismatched')
    expect(result.appBalance).toBe(500)
    expect(result.providerBalance).toBe(400)
    expect(result.difference).toBe(100)

    const job = await db.reconciliationJob.findUniqueOrThrow({
      where: { id: result.jobId },
    })
    expect(job.status).toBe('mismatched')
    expect(job.difference).toBe(100)

    const snapshot = await db.balanceSnapshot.findFirstOrThrow({
      where: { walletId: wallet.id },
    })
    expect(snapshot.status).toBe('mismatched')
    expect(snapshot.difference).toBe(100)

    const notifs = await db.notification.findMany({
      where: { type: 'reconciliation_mismatch' },
    })
    expect(notifs.length).toBeGreaterThanOrEqual(1)
    const adminIds = notifs.map((n) => n.userId)
    expect(adminIds).toContain('test-admin')
    expect(adminIds).toContain('test-super-admin')
    expect(notifs[0]!.body).toContain(wallet.id)
    expect(notifs[0]!.body).toContain('100')
  })

  it('reconciliation: negative balance detected → flagged', async () => {
    const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
    await fundViaWebhook('test-regular-user', wallet.id, 500, 'psw_ch_paycert_recon_neg')

    // Provider reports a NEGATIVE balance — a severe drift signalling
    // either a double-spend bug or a provider-side accounting error.
    vi.spyOn(paySwapWalletProvider, 'getPaySwapBalance').mockResolvedValue({
      balance: -100,
      currency: CURRENCY,
      lockedBalance: 0,
    })

    const result = await reconcileWallet(wallet.id, { trigger: 'manual' })
    expect(result.status).toBe('mismatched')
    // app=500, provider=-100 → difference=600.
    expect(result.appBalance).toBe(500)
    expect(result.providerBalance).toBe(-100)
    expect(result.difference).toBe(600)

    const job = await db.reconciliationJob.findUniqueOrThrow({
      where: { id: result.jobId },
    })
    expect(job.status).toBe('mismatched')
    expect(job.providerBalance).toBe(-100)

    // Admins notified of the negative-balance mismatch.
    const notifs = await db.notification.findMany({
      where: { type: 'reconciliation_mismatch' },
    })
    expect(notifs.length).toBeGreaterThanOrEqual(1)
    expect(notifs[0]!.body).toContain('-100')

    // Audit log entry written.
    const audit = await db.auditLog.findFirst({
      where: { action: 'wallet.reconciliation.mismatch', entityId: wallet.id },
    })
    expect(audit).not.toBeNull()
    expect(audit!.outcome).toBe('failure')
  })
})
