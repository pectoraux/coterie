/**
 * Integrity check tests (A7).
 *
 * Verifies that the data-consistency checks correctly detect (and pass on)
 * known-good and known-bad data states.
 *
 *   - `wallet balance matches ledger` — run the check after legitimate
 *     transactions; verify it passes.
 *   - `orphan partnership detected` — manually create a partnership with a
 *     non-existent userId; verify the check flags it.
 *   - `expired verification detected` — create a VerificationBadge with
 *     expiresAt in the past + status='verified'; verify the check flags it.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '@/lib/db'
import { walletService } from '@/lib/payment/wallet-service'
import {
  runAllChecks,
  runCheck,
  listChecks,
} from '@/lib/integrity/checks'
import { cleanDb, seedTestData } from './helpers/seed'

const CURRENCY = 'tUSD'

describe('integrity: wallet balance matches ledger', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('the wallet_balance check passes after legitimate transactions', async () => {
    // Build up a normal transaction history.
    await walletService.deposit('test-regular-user', 500, CURRENCY, 'stripe', 'integ_setup_d1')
    await walletService.withdraw('test-regular-user', 100, CURRENCY, 'stripe', 'integ_setup_w1')
    await walletService.transfer('test-regular-user', 'test-admin', 75, CURRENCY, 'subscription', 'integ_setup_t1')

    const result = await runCheck('wallet_balance')
    expect(result.passed).toBe(true)
    expect(result.issues.length).toBe(0)
    // At least 2 wallets exist (regular-user + admin).
    expect(result.summary).toMatch(/\d+ wallet\(s\) checked/)
  })
})

describe('integrity: orphan partnership detected', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('the orphan_partnership check flags a partnership with non-existent user IDs', async () => {
    // Create a profile owned by the admin user (so profileId is valid).
    const profile = await db.profile.findUniqueOrThrow({ where: { ownerId: 'test-admin' } })

    // Insert a partnership pointing at a non-existent owner + holder.
    // FK checks are off in the test helper, so this insert succeeds.
    await db.$executeRawUnsafe('PRAGMA foreign_keys=OFF')
    await db.partnership.create({
      data: {
        profileId: profile.id,
        ownerId: 'nonexistent-owner-id',
        holderId: 'nonexistent-holder-id',
        state: 'active',
        duration: 'monthly',
        slots: 1,
        pricePerCycle: 100,
        startDate: new Date(),
        endDate: new Date(Date.now() + 30 * 86400_000),
        active: true,
      },
    })
    await db.$executeRawUnsafe('PRAGMA foreign_keys=ON')

    const result = await runCheck('orphan_partnership')
    expect(result.passed).toBe(false)
    expect(result.issues.length).toBeGreaterThanOrEqual(2)

    // Both the nonexistent owner and holder should be flagged.
    const types = result.issues.map((i) => i.details)
    expect(types.some((d) => d.includes('nonexistent-owner-id'))).toBe(true)
    expect(types.some((d) => d.includes('nonexistent-holder-id'))).toBe(true)

    // All issues should be high severity.
    for (const issue of result.issues) {
      expect(issue.severity).toBe('high')
      expect(issue.type).toBe('orphan_partnership')
    }
  })
})

describe('integrity: expired verification detected', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('the expired_verification check flags a verified badge past its expiresAt', async () => {
    // Create a badge that is 'verified' but expired 1 day ago.
    await db.verificationBadge.create({
      data: {
        userId: 'test-regular-user',
        category: 'std',
        status: 'verified',
        value: 'Clear',
        provider: 'lab',
        issuedAt: new Date(Date.now() - 30 * 86400_000),
        expiresAt: new Date(Date.now() - 86400_000), // 1 day ago
      },
    })

    const result = await runCheck('expired_verification')
    expect(result.passed).toBe(false)
    expect(result.issues.length).toBeGreaterThanOrEqual(1)

    const issue = result.issues.find((i) => i.type === 'expired_verification_badge')
    expect(issue).toBeTruthy()
    expect(issue!.severity).toBe('medium')
    expect(issue!.details).toContain('verified')
    expect(issue!.details).toContain('in the past')
  })
})

describe('integrity: runAllChecks returns every registered check', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('returns a result for each registered check, all passing on a clean DB', async () => {
    const results = await runAllChecks()
    const names = results.map((r) => r.name)
    const expected = listChecks()
    expect(names.sort()).toEqual(expected.sort())
    expect(results.length).toBe(12)

    // On a clean DB with no financial history, all checks should pass.
    for (const r of results) {
      expect(r.passed).toBe(true)
      expect(r.issues.length).toBe(0)
      expect(r.checkedAt).toBeInstanceOf(Date)
    }
  })
})
