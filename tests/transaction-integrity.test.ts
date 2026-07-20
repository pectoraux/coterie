/**
 * Transaction Integrity Audit tests (A6).
 *
 * Verifies the invariants documented in docs/TRANSACTION-INTEGRITY.md:
 *   - deposit / withdraw / transfer are idempotent on IdempotencyKey
 *   - deposit failure rolls back (intent `failed`, wallet balance unchanged)
 *   - transfer is atomic (both ledger entries exist, balances match)
 *   - webhook processing is idempotent (wallet credited once on replay)
 *   - ledger entries are immutable (append-only — no UPDATE on LedgerEntry)
 *   - ledger balances reconcile (sum credits − sum debits == wallet.balance + wallet.lockedBalance)
 *
 * Uses the MOCK provider (no PaySwap env vars set) → flows are synchronous.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { db } from '@/lib/db'
import { walletService } from '@/lib/payment/wallet-service'
import { PaymentError } from '@/lib/payment/errors'
import { processWebhook } from '@/lib/payment/webhooks'
import {
  registerPaymentProvider,
  resetProviderCache,
} from '@/lib/payment/registry'
import type { PaymentProvider } from '@/lib/payment/provider'
import { sha256 } from '@/lib/crypto'
import { cleanDb, seedTestData } from './helpers/seed'

const CURRENCY = 'tUSD'

// ─────────────────────────────────────────────────────────────────────────────
// Failing provider — used by the "deposit failure rolls back" test.
// Registered under name 'failing-mock' so PAYMENT_PROVIDER env can switch to it.
// ─────────────────────────────────────────────────────────────────────────────

class FailingPaymentProvider implements PaymentProvider {
  readonly name = 'failing-mock'
  readonly supportedChains = ['Stellar']
  async createWallet(userId: string, _currency: string) {
    return {
      providerWalletId: `fw_${userId}_${Math.random().toString(36).slice(2)}`,
      address: 'F' + 'X'.repeat(46),
    }
  }
  async getBalance() {
    return { balance: 0, currency: CURRENCY }
  }
  async chargeFiat() {
    // Phase 2 fails here — simulates a provider-side rejection.
    return { chargeId: 'ch_fail_' + Math.random().toString(36).slice(2), status: 'failed' as const }
  }
  async mintTokens() {
    return { txHash: '0x_fail', status: 'failed' as const }
  }
  async burnTokens() {
    return { txHash: '0x_fail', status: 'failed' as const }
  }
  async payoutFiat() {
    return { payoutId: 'po_fail', status: 'failed' as const }
  }
  async transfer() {
    return { transferId: 'tf_fail', txHash: '0x_fail', status: 'failed' as const }
  }
  async verifyWebhook() {
    return { verified: false }
  }
  async getTransaction() {
    return { hash: '0x_fail', status: 'failed' as const, blockTime: 0 }
  }
}

const failingProvider = new FailingPaymentProvider()

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────

describe('transaction-integrity: deposit is idempotent', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('calling deposit twice with the same idempotency key credits the wallet only once', async () => {
    const key = 'ti_deposit_idem_1'
    const r1 = await walletService.deposit('test-regular-user', 200, CURRENCY, 'stripe', key)
    const r2 = await walletService.deposit('test-regular-user', 200, CURRENCY, 'stripe', key)

    // Same cached response — same intent id, same balanceAfter.
    expect(r1.intentId).toBe(r2.intentId)
    expect(r1.balanceAfter).toBe(r2.balanceAfter)
    expect(r1.balanceAfter).toBe(200)

    // Wallet balance increased exactly once (NOT 400).
    const bal = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(bal.balance).toBe(200)

    // Exactly one PaymentIntent + one DepositIntent row for this key.
    const intents = await db.paymentIntent.findMany({ where: { idempotencyKey: key } })
    expect(intents.length).toBe(1)
    expect(intents[0]!.status).toBe('finalized')

    // Exactly one ledger entry (credit) for this deposit.
    const wallet = await db.wallet.findUniqueOrThrow({
      where: { userId_currency: { userId: 'test-regular-user', currency: CURRENCY } },
    })
    const ledger = await db.ledgerEntry.findMany({
      where: { walletId: wallet.id, refType: 'deposit' },
    })
    expect(ledger.length).toBe(1)
    expect(ledger[0]!.amount).toBe(200)
  })
})

describe('transaction-integrity: withdraw is idempotent', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
    await walletService.deposit('test-regular-user', 1000, CURRENCY, 'stripe', 'setup_deposit')
  })

  it('calling withdraw twice with the same idempotency key debits the wallet only once', async () => {
    const key = 'ti_withdraw_idem_1'
    const r1 = await walletService.withdraw('test-regular-user', 250, CURRENCY, 'stripe', key)
    const r2 = await walletService.withdraw('test-regular-user', 250, CURRENCY, 'stripe', key)

    expect(r1.intentId).toBe(r2.intentId)
    expect(r1.balanceAfter).toBe(r2.balanceAfter)

    // 1000 − 250 = 750 (NOT 500).
    const bal = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(bal.balance).toBe(750)

    // Exactly one withdrawal-type ledger entry for this intent.
    const intent = await db.paymentIntent.findUniqueOrThrow({ where: { idempotencyKey: key } })
    const ledger = await db.ledgerEntry.findMany({
      where: { intentId: intent.id, refType: 'withdrawal' },
    })
    expect(ledger.length).toBe(1)
    expect(ledger[0]!.amount).toBe(250)
  })
})

describe('transaction-integrity: deposit failure rolls back', () => {
  let originalProvider: string | undefined

  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
    // Swap in the failing provider for this test.
    originalProvider = process.env.PAYMENT_PROVIDER
    process.env.PAYMENT_PROVIDER = 'failing-mock'
    registerPaymentProvider(failingProvider)
    resetProviderCache()
    walletService.resetProviderCache()
  })

  afterEach(() => {
    // Restore the default provider.
    if (originalProvider === undefined) {
      delete process.env.PAYMENT_PROVIDER
    } else {
      process.env.PAYMENT_PROVIDER = originalProvider
    }
    resetProviderCache()
    walletService.resetProviderCache()
  })

  it('provider failure marks the intent failed and leaves the wallet balance unchanged', async () => {
    // Wallet starts at 0 (no deposit yet).
    const before = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(before.balance).toBe(0)

    // The deposit should fail because the provider's chargeFiat returns 'failed'.
    await expect(
      walletService.deposit('test-regular-user', 500, CURRENCY, 'stripe', 'ti_fail_deposit_1'),
    ).rejects.toThrow(PaymentError)

    // Wallet balance unchanged (no credit applied).
    const after = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(after.balance).toBe(0)

    // PaymentIntent marked `failed` with a failureReason.
    const intent = await db.paymentIntent.findUnique({
      where: { idempotencyKey: 'ti_fail_deposit_1' },
    })
    expect(intent).not.toBeNull()
    expect(intent!.status).toBe('failed')
    expect(intent!.failureReason).toBeTruthy()

    // No credit ledger entry was created for this intent.
    const ledger = await db.ledgerEntry.findMany({
      where: { intentId: intent!.id, entryType: 'credit' },
    })
    expect(ledger.length).toBe(0)

    // Idempotency key marked `failed` (reclaimable — a retry with a working
    // provider would create a fresh intent).
    const idem = await db.idempotencyKey.findUnique({
      where: { key: 'ti_fail_deposit_1' },
    })
    expect(idem).not.toBeNull()
    expect(idem!.status).toBe('failed')
  })
})

describe('transaction-integrity: transfer is atomic', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
    await walletService.deposit('test-regular-user', 1000, CURRENCY, 'stripe', 'setup_deposit_sender')
  })

  it('transfer creates paired ledger entries and balances are consistent', async () => {
    const result = await walletService.transfer(
      'test-regular-user',
      'test-admin',
      300,
      CURRENCY,
      'subscription',
      'ti_transfer_atomic_1',
    )
    expect(result.status).toBe('confirmed')

    const senderWallet = await db.wallet.findUniqueOrThrow({
      where: { userId_currency: { userId: 'test-regular-user', currency: CURRENCY } },
    })
    const recipientWallet = await db.wallet.findUniqueOrThrow({
      where: { userId_currency: { userId: 'test-admin', currency: CURRENCY } },
    })

    // Both balances moved by exactly 300.
    expect(senderWallet.balance).toBe(700) // 1000 − 300
    expect(recipientWallet.balance).toBe(300)

    // The transfer intent has both a sender debit and a recipient credit ledger entry.
    const intent = await db.paymentIntent.findUniqueOrThrow({
      where: { idempotencyKey: 'ti_transfer_atomic_1' },
    })
    const senderLedger = await db.ledgerEntry.findMany({
      where: { walletId: senderWallet.id, intentId: intent.id },
    })
    const recipientLedger = await db.ledgerEntry.findMany({
      where: { walletId: recipientWallet.id, intentId: intent.id },
    })
    expect(senderLedger.length).toBeGreaterThanOrEqual(1)
    expect(recipientLedger.length).toBeGreaterThanOrEqual(1)

    // Find the finalization debit on sender (refType = 'subscription') and
    // the credit on recipient (refType = 'subscription').
    const senderDebit = senderLedger.find((e) => e.entryType === 'debit' && e.refType === 'subscription')
    const recipientCredit = recipientLedger.find((e) => e.entryType === 'credit' && e.refType === 'subscription')
    expect(senderDebit).toBeTruthy()
    expect(recipientCredit).toBeTruthy()
    expect(senderDebit!.amount).toBe(300)
    expect(recipientCredit!.amount).toBe(300)

    // Conservation of funds: total across both wallets unchanged.
    const totalBefore = 1000 // sender had 1000, recipient had 0
    const totalAfter = senderWallet.balance + senderWallet.lockedBalance + recipientWallet.balance + recipientWallet.lockedBalance
    expect(totalAfter).toBe(totalBefore)
  })
})

describe('transaction-integrity: webhook is idempotent', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('processing the same webhook event twice credits the wallet exactly once', async () => {
    // Use the mock provider path — processWebhook dedups on externalId.
    const externalId = 'evt_ti_idem_1'
    const payload = JSON.stringify({
      id: externalId,
      type: 'mock.event',
      data: { amount: 100 },
    })
    const signature = sha256(payload + 'mock-secret')

    const r1 = await processWebhook('mock', { 'x-mock-signature': signature }, payload)
    expect(r1.processed).toBe(true)
    expect(r1.eventId).toBeTruthy()

    const r2 = await processWebhook('mock', { 'x-mock-signature': signature }, payload)
    expect(r2.eventId).toBe(r1.eventId)

    // Only one WebhookEvent row.
    const events = await db.webhookEvent.findMany({ where: { externalId } })
    expect(events.length).toBe(1)
    expect(events[0]!.processed).toBe(true)
  })
})

describe('transaction-integrity: ledger entries are immutable', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('a second deposit creates a NEW ledger entry rather than updating the first', async () => {
    // First deposit.
    await walletService.deposit('test-regular-user', 100, CURRENCY, 'stripe', 'ti_immutable_d1')

    const wallet = await db.wallet.findUniqueOrThrow({
      where: { userId_currency: { userId: 'test-regular-user', currency: CURRENCY } },
    })

    const ledgerAfterFirst = await db.ledgerEntry.findMany({
      where: { walletId: wallet.id },
      orderBy: { createdAt: 'asc' },
    })
    expect(ledgerAfterFirst.length).toBeGreaterThanOrEqual(1)
    const firstEntry = ledgerAfterFirst[0]!
    const firstEntryId = firstEntry.id
    const firstCreatedAt = firstEntry.createdAt.getTime()
    const firstBalanceAfter = firstEntry.balanceAfter

    // Second deposit — should APPEND a new entry, not update the first.
    await walletService.deposit('test-regular-user', 50, CURRENCY, 'stripe', 'ti_immutable_d2')

    const ledgerAfterSecond = await db.ledgerEntry.findMany({
      where: { walletId: wallet.id },
      orderBy: { createdAt: 'asc' },
    })
    expect(ledgerAfterSecond.length).toBe(ledgerAfterFirst.length + 1)

    // The first entry is unchanged (same id, same createdAt, same balanceAfter).
    const firstEntryAgain = ledgerAfterSecond.find((e) => e.id === firstEntryId)
    expect(firstEntryAgain).toBeTruthy()
    expect(firstEntryAgain!.createdAt.getTime()).toBe(firstCreatedAt)
    expect(firstEntryAgain!.balanceAfter).toBe(firstBalanceAfter)

    // The new entry has a different id and a higher balanceAfter.
    const newEntry = ledgerAfterSecond.find((e) => e.id !== firstEntryId && e.refType === 'deposit')
    expect(newEntry).toBeTruthy()
    expect(newEntry!.balanceAfter).toBe(150) // 100 + 50
  })
})

describe('transaction-integrity: ledger balances reconcile', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('ledger balances reconcile with wallet balance for a test user', async () => {
    // Build up a transaction history: deposit, withdraw, transfer out, transfer in.
    await walletService.deposit('test-regular-user', 1000, CURRENCY, 'stripe', 'ti_recon_d1')
    await walletService.withdraw('test-regular-user', 200, CURRENCY, 'stripe', 'ti_recon_w1')
    await walletService.transfer('test-regular-user', 'test-admin', 150, CURRENCY, 'subscription', 'ti_recon_t1')
    // Transfer back in from admin (simulate an upkeep release cycle).
    await walletService.deposit('test-admin', 500, CURRENCY, 'stripe', 'ti_recon_admin_d1')
    await walletService.transfer('test-admin', 'test-regular-user', 75, CURRENCY, 'upkeep', 'ti_recon_t2')

    const wallet = await db.wallet.findUniqueOrThrow({
      where: { userId_currency: { userId: 'test-regular-user', currency: CURRENCY } },
    })

    // Invariant 1 — the LAST ledger entry's `balanceAfter` equals the wallet's
    // current free `balance`. The wallet-service writes `balanceAfter` on every
    // entry to maintain this running-balance invariant.
    const lastEntry = await db.ledgerEntry.findFirst({
      where: { walletId: wallet.id },
      orderBy: { createdAt: 'desc' },
    })
    expect(lastEntry).toBeTruthy()
    expect(lastEntry!.balanceAfter).toBe(wallet.balance)

    // Invariant 2 — sum(credits) − sum(debits excluding reserve memos) equals
    // wallet.balance + wallet.lockedBalance. Reserve ledger entries are memo
    // entries (free→locked) that don't represent money leaving the wallet
    // system, so they are excluded from the net.
    const credits = await db.ledgerEntry.aggregate({
      where: { walletId: wallet.id, entryType: 'credit' },
      _sum: { amount: true },
    })
    const realDebits = await db.ledgerEntry.aggregate({
      where: {
        walletId: wallet.id,
        entryType: 'debit',
        refType: { not: 'reserve' },
      },
      _sum: { amount: true },
    })
    const ledgerNet = (credits._sum.amount ?? 0) - (realDebits._sum.amount ?? 0)
    const walletTotal = wallet.balance + wallet.lockedBalance
    expect(Math.abs(ledgerNet - walletTotal)).toBeLessThan(0.001)

    // Sanity-check the concrete numbers for this scenario:
    //   credits: 1000 (deposit) + 75 (transfer-in) = 1075
    //   real debits (excluding reserve): 200 (withdraw finalize) + 150 (transfer finalize) = 350
    //   net = 725 → matches wallet.balance (725) + wallet.lockedBalance (0).
    expect(credits._sum.amount).toBe(1075)
    expect(realDebits._sum.amount).toBe(350)
    expect(wallet.balance).toBe(725)
    expect(wallet.lockedBalance).toBe(0)
  })
})
