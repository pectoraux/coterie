/**
 * Payment flow tests — WalletService deposit / withdraw / transfer,
 * idempotency, ledger auditability, webhook duplicate handling.
 *
 * Uses the MOCK provider (no PaySwap env vars set) → flows are synchronous.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '@/lib/db'
import { walletService } from '@/lib/payment/wallet-service'
import {
  InsufficientFundsError,
  IdempotencyConflictError,
} from '@/lib/payment/errors'
import { processWebhook } from '@/lib/payment/webhooks'
import { sha256 } from '@/lib/crypto'
import { cleanDb, seedTestData } from './helpers/seed'

const CURRENCY = 'tUSD'

describe('payments: deposit intent creation', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('walletService.deposit creates a PaymentIntent + DepositIntent + LedgerEntry', async () => {
    const result = await walletService.deposit(
      'test-regular-user',
      500,
      CURRENCY,
      'stripe',
      'deposit_test_key_1',
    )
    expect(result.status).toBe('confirmed')
    expect(result.amount).toBe(500)
    expect(result.intentId).toBeTruthy()
    expect(result.balanceAfter).toBe(500)

    const intent = await db.paymentIntent.findUnique({
      where: { id: result.intentId },
      include: { deposit: true },
    })
    expect(intent).not.toBeNull()
    expect(intent!.intentType).toBe('deposit')
    expect(intent!.status).toBe('finalized')
    expect(intent!.deposit).not.toBeNull()
    expect(intent!.deposit!.fiatAmount).toBe(500)
    expect(intent!.deposit!.fiatMethod).toBe('stripe')

    const ledger = await db.ledgerEntry.findMany({
      where: { walletId: intent!.deposit!.walletId, refType: 'deposit' },
    })
    expect(ledger.length).toBe(1)
    expect(ledger[0]!.amount).toBe(500)
    expect(ledger[0]!.balanceAfter).toBe(500)
  })
})

describe('payments: deposit credits wallet', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('balance increases by the deposit amount', async () => {
    const before = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(before.balance).toBe(0)

    await walletService.deposit(
      'test-regular-user',
      250,
      CURRENCY,
      'stripe',
      'deposit_credit_test',
    )

    const after = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(after.balance).toBe(250)
  })
})

describe('payments: deposit idempotency', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('same idempotencyKey returns cached result, no double-credit', async () => {
    const key = 'deposit_idem_key_xyz'
    const r1 = await walletService.deposit(
      'test-regular-user',
      100,
      CURRENCY,
      'stripe',
      key,
    )
    const r2 = await walletService.deposit(
      'test-regular-user',
      100,
      CURRENCY,
      'stripe',
      key,
    )
    expect(r1.intentId).toBe(r2.intentId)
    expect(r1.balanceAfter).toBe(r2.balanceAfter)

    const balance = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(balance.balance).toBe(100) // NOT 200
  })

  it('reusing a key for a DIFFERENT operation throws IdempotencyConflictError', async () => {
    const key = 'shared_key_for_two_ops'
    await walletService.deposit(
      'test-regular-user',
      100,
      CURRENCY,
      'stripe',
      key,
    )
    await expect(
      walletService.withdraw(
        'test-regular-user',
        50,
        CURRENCY,
        'stripe',
        key,
      ),
    ).rejects.toThrow(IdempotencyConflictError)
  })
})

describe('payments: withdrawal', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
    // Fund the wallet first.
    await walletService.deposit(
      'test-regular-user',
      1000,
      CURRENCY,
      'stripe',
      'setup_deposit',
    )
  })

  it('withdraw debits the wallet balance', async () => {
    const result = await walletService.withdraw(
      'test-regular-user',
      300,
      CURRENCY,
      'stripe',
      'withdraw_test_1',
    )
    expect(result.status).toBe('confirmed')
    expect(result.amount).toBe(300)
    const balance = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(balance.balance).toBe(700)
  })

  it('insufficient funds throws InsufficientFundsError', async () => {
    await expect(
      walletService.withdraw(
        'test-regular-user',
        10_000,
        CURRENCY,
        'stripe',
        'withdraw_insufficient',
      ),
    ).rejects.toThrow(InsufficientFundsError)
  })

  it('withdrawal idempotency — same key returns cached result', async () => {
    const key = 'withdraw_idem_key'
    const r1 = await walletService.withdraw(
      'test-regular-user',
      100,
      CURRENCY,
      'stripe',
      key,
    )
    const r2 = await walletService.withdraw(
      'test-regular-user',
      100,
      CURRENCY,
      'stripe',
      key,
    )
    expect(r1.intentId).toBe(r2.intentId)
    const balance = await walletService.getBalance('test-regular-user', CURRENCY)
    expect(balance.balance).toBe(900) // 1000 - 100, NOT 800
  })
})

describe('payments: transfer', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
    await walletService.deposit(
      'test-regular-user',
      500,
      CURRENCY,
      'stripe',
      'setup_deposit_sender',
    )
  })

  it('moves funds from one wallet to another', async () => {
    const result = await walletService.transfer(
      'test-regular-user',
      'test-admin',
      150,
      CURRENCY,
      'subscription',
      'transfer_test_1',
    )
    expect(result.status).toBe('confirmed')
    expect(result.amount).toBe(150)

    const senderBal = await walletService.getBalance('test-regular-user', CURRENCY)
    const recvBal = await walletService.getBalance('test-admin', CURRENCY)
    expect(senderBal.balance).toBe(350)
    expect(recvBal.balance).toBe(150)
  })

  it('transfer to self is rejected', async () => {
    await expect(
      walletService.transfer(
        'test-regular-user',
        'test-regular-user',
        100,
        CURRENCY,
        'subscription',
        'transfer_self',
      ),
    ).rejects.toThrow(/same user/i)
  })

  it('transfer with insufficient balance throws InsufficientFundsError', async () => {
    await expect(
      walletService.transfer(
        'test-regular-user',
        'test-admin',
        10_000,
        CURRENCY,
        'subscription',
        'transfer_insufficient',
      ),
    ).rejects.toThrow(InsufficientFundsError)
  })
})

describe('payments: ledger entry auditability', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('every operation creates a LedgerEntry with balanceAfter', async () => {
    // Deposit.
    const d = await walletService.deposit(
      'test-regular-user',
      200,
      CURRENCY,
      'stripe',
      'audit_deposit',
    )
    // Withdraw.
    const w = await walletService.withdraw(
      'test-regular-user',
      50,
      CURRENCY,
      'stripe',
      'audit_withdraw',
    )
    // Transfer to admin.
    const t = await walletService.transfer(
      'test-regular-user',
      'test-admin',
      30,
      CURRENCY,
      'subscription',
      'audit_transfer',
    )

    const wallet = await db.wallet.findUniqueOrThrow({
      where: { userId_currency: { userId: 'test-regular-user', currency: CURRENCY } },
    })

    const ledger = await db.ledgerEntry.findMany({
      where: { walletId: wallet.id },
      orderBy: { createdAt: 'asc' },
    })

    // Expected ledger rows:
    //   1. deposit credit (balanceAfter = 200)
    //   2. withdraw reserve debit (balanceAfter = 150) — free → locked
    //   3. transfer reserve debit (balanceAfter = 120) — free → locked
    //   4. transfer finalization debit (balanceAfter = 120, locked→ out)
    // The withdrawal's finalization ledger (locked→debit) has balanceAfter = 150
    // (free balance unchanged in the finalization step).
    expect(ledger.length).toBeGreaterThanOrEqual(3)
    // All ledger entries must have a numeric balanceAfter.
    for (const entry of ledger) {
      expect(typeof entry.balanceAfter).toBe('number')
      expect(Number.isFinite(entry.balanceAfter)).toBe(true)
    }
    // The first deposit ledger entry has balanceAfter = 200.
    expect(ledger[0]!.entryType).toBe('credit')
    expect(ledger[0]!.amount).toBe(200)
    expect(ledger[0]!.balanceAfter).toBe(200)

    // Sanity: deposit + withdraw + transfer intents all created.
    expect(d.intentId).toBeTruthy()
    expect(w.intentId).toBeTruthy()
    expect(t.intentId).toBeTruthy()
  })
})

describe('payments: webhook duplicate handling', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('processing the same webhook event twice does not double-create', async () => {
    const externalId = 'evt_test_dup_1'
    const payload = JSON.stringify({
      id: externalId,
      type: 'mock.event',
      data: { foo: 'bar' },
    })
    const signature = sha256(payload + 'mock-secret')

    const r1 = await processWebhook('mock', {
      'x-mock-signature': signature,
    }, payload)
    expect(r1.processed).toBe(true)
    expect(r1.eventId).toBeTruthy()

    const r2 = await processWebhook('mock', {
      'x-mock-signature': signature,
    }, payload)
    // Second call is a duplicate — same externalId → no new row, processed=false.
    expect(r2.eventId).toBe(r1.eventId)
    expect(r2.processed).toBe(true) // The original was processed.

    const events = await db.webhookEvent.findMany({
      where: { externalId },
    })
    expect(events.length).toBe(1)
  })

  it('unverified webhook (bad signature) throws WebhookVerificationError', async () => {
    const payload = JSON.stringify({
      id: 'evt_bad_sig',
      type: 'mock.event',
    })
    await expect(
      processWebhook('mock', { 'x-mock-signature': 'wrong' }, payload),
    ).rejects.toThrow(/signature verification failed/i)
  })

  it('two different webhook events create two distinct rows', async () => {
    for (const id of ['evt_unique_a', 'evt_unique_b']) {
      const payload = JSON.stringify({ id, type: 'mock.event' })
      const sig = sha256(payload + 'mock-secret')
      await processWebhook('mock', { 'x-mock-signature': sig }, payload)
    }
    const events = await db.webhookEvent.findMany({
      where: { externalId: { in: ['evt_unique_a', 'evt_unique_b'] } },
    })
    expect(events.length).toBe(2)
  })
})
