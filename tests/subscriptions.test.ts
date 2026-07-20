/**
 * Subscription engine tests — cycle creation, payout distribution,
 * rating-based payout reduction, cycle processing, insufficient funds.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '@/lib/db'
import { subscriptionEngine } from '@/lib/domain-engine/subscription-engine'
import { advanceApplication } from '@/lib/domain-engine/state-machines'
import { walletService } from '@/lib/payment/wallet-service'
import { InsufficientFundsError } from '@/lib/payment/errors'
import { cleanDb, seedTestData } from './helpers/seed'
import { newIdempotencyKey } from '@/lib/crypto'

const CURRENCY = 'tUSD'

async function activatePartnershipWithFunds(opts: {
  duration?: string
  slots?: number
  fundHolder?: number
  pricePerCycle?: number
} = {}) {
  const seed = await seedTestData()
  // Create application.
  const app = await db.application.create({
    data: {
      profileId: seed.profileId,
      applicantId: seed.regularUserId,
      state: 'draft',
      duration: opts.duration ?? 'monthly',
      slotsRequested: opts.slots ?? 1,
      exclusiveAll: false,
      offeredPrice: opts.pricePerCycle ?? 100,
    },
  })
  await advanceApplication(null, app.id, 'submit', { actorId: seed.regularUserId })

  // Fund the holder so cycle #1 can succeed.
  if (opts.fundHolder !== 0) {
    await walletService.deposit(
      seed.regularUserId,
      opts.fundHolder ?? 10_000,
      CURRENCY,
      'stripe',
      newIdempotencyKey('fund'),
    )
  }

  const result = await subscriptionEngine.activatePartnership(app.id, seed.regularUserId)
  return { ...result, seed, appId: app.id }
}

describe('subscriptions: monthly cycle creation', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('activatePartnership creates MonthlyCycles for the partnership duration (monthly=1)', async () => {
    const { partnership } = await activatePartnershipWithFunds({ duration: 'monthly' })
    const cycles = await db.monthlyCycle.findMany({
      where: { partnershipId: partnership.id },
      orderBy: { cycleNumber: 'asc' },
    })
    expect(cycles.length).toBeGreaterThanOrEqual(1)
    expect(cycles[0]!.cycleNumber).toBe(1)
    expect(cycles[0]!.state).toMatch(/paid|completed|scheduled|invoiced/)
  })
})

describe('subscriptions: yearly cycle creation', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('yearly partnership creates 12 cycles', async () => {
    const { partnership } = await activatePartnershipWithFunds({ duration: 'yearly' })
    const cycles = await db.monthlyCycle.findMany({
      where: { partnershipId: partnership.id },
      orderBy: { cycleNumber: 'asc' },
    })
    expect(cycles.length).toBe(12)
    expect(cycles[11]!.cycleNumber).toBe(12)
  })
})

describe('subscriptions: payout distribution', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('cycle is processed with correct fee/upkeep/reserve/escrow split', async () => {
    const { partnership, firstCycle } = await activatePartnershipWithFunds({
      duration: 'monthly',
      pricePerCycle: 100,
    })
    expect(firstCycle).not.toBeNull()
    const cycle = await db.monthlyCycle.findUniqueOrThrow({
      where: { id: firstCycle!.id },
    })

    // Distribution = AppConfig defaults: 10 / 60 / 15 / 15.
    expect(cycle.grossAmount).toBe(100)
    expect(cycle.platformFee).toBeCloseTo(10, 5)
    expect(cycle.upkeepAmount).toBeCloseTo(60, 5)
    expect(cycle.reserveAmount).toBeCloseTo(15, 5)
    expect(cycle.escrowAmount).toBeCloseTo(15, 5)
    expect(cycle.platformFee + cycle.upkeepAmount + cycle.reserveAmount + cycle.escrowAmount).toBeCloseTo(100, 5)

    // Cycle #1 should be `paid` after activatePartnership processed it.
    expect(cycle.state).toBe('paid')

    // Verify the holder's wallet was debited the gross.
    const holderBal = await walletService.getBalance(partnership.holderId, CURRENCY)
    expect(holderBal.balance).toBeCloseTo(10_000 - 100, 5)
    // Verify the owner's wallet has the upkeep locked (60) + reserve (15) + escrow (15) = 90 locked.
    const ownerBal = await walletService.getBalance(partnership.ownerId, CURRENCY)
    expect(ownerBal.lockedBalance).toBeCloseTo(60 + 15 + 15, 5)
    // And the platform fee moved to the treasury.
    const treasury = await db.user.findUnique({ where: { id: 'treasury_system' } })
    expect(treasury).not.toBeNull()
    const treasuryBal = await walletService.getBalance(treasury!.id, CURRENCY)
    expect(treasuryBal.balance).toBeCloseTo(10, 5)
  })
})

describe('subscriptions: rating-based payout reduction', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('1-star rating → 40% payout; 5-star → 80%', async () => {
    // Two partnerships, two cycles, two ratings.
    const r1 = await activatePartnershipWithFunds({
      duration: 'monthly',
      pricePerCycle: 100,
    })
    const r5 = await activatePartnershipWithFunds({
      duration: 'monthly',
      pricePerCycle: 100,
    })

    // Set rating on cycle r1 → 1 star.
    await db.monthlyCycle.update({
      where: { id: r1.firstCycle!.id },
      data: { ratingAverage: 1.0 },
    })
    // Set rating on cycle r5 → 5 stars.
    await db.monthlyCycle.update({
      where: { id: r5.firstCycle!.id },
      data: { ratingAverage: 5.0 },
    })

    const payout1 = await subscriptionEngine.applyMonthlyPayout(r1.firstCycle!.id)
    const payout5 = await subscriptionEngine.applyMonthlyPayout(r5.firstCycle!.id)

    // upkeep = 60. 40% → 24, 80% → 48.
    expect(payout1.payoutPercent).toBeCloseTo(40, 5)
    expect(payout1.released).toBeCloseTo(24, 5)
    expect(payout5.payoutPercent).toBeCloseTo(80, 5)
    expect(payout5.released).toBeCloseTo(48, 5)

    // Higher rating → higher payout.
    expect(payout5.released).toBeGreaterThan(payout1.released)
  })

  it('interpolation between tiers (3.5★ → 65%)', async () => {
    const r = await activatePartnershipWithFunds({ pricePerCycle: 100 })
    await db.monthlyCycle.update({
      where: { id: r.firstCycle!.id },
      data: { ratingAverage: 3.5 },
    })
    const payout = await subscriptionEngine.applyMonthlyPayout(r.firstCycle!.id)
    // upkeep = 60, 65% → 39.
    expect(payout.payoutPercent).toBeCloseTo(65, 5)
    expect(payout.released).toBeCloseTo(39, 5)
  })
})

describe('subscriptions: cycle processing', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('processCycle charges the holder and credits the owner upkeep (locked)', async () => {
    const r = await activatePartnershipWithFunds({ pricePerCycle: 100 })
    // processCycle is already called inside activatePartnership for cycle #1.
    // Re-running it should be a no-op (idempotent — state='paid').
    const result = await subscriptionEngine.processCycle(r.firstCycle!.id)
    expect(result.state).toBe('paid')
    // Holder debited.
    const holder = await walletService.getBalance(r.partnership.holderId, CURRENCY)
    expect(holder.balance).toBeCloseTo(10_000 - 100, 5)
    // Owner has upkeep locked (60) + reserve (15) + escrow (15).
    const owner = await walletService.getBalance(r.partnership.ownerId, CURRENCY)
    expect(owner.lockedBalance).toBeCloseTo(90, 5)
  })

  it('processCycle on a non-existent id throws', async () => {
    await expect(
      subscriptionEngine.processCycle('no-such-cycle'),
    ).rejects.toThrow(/Cycle not found/i)
  })
})

describe('subscriptions: insufficient funds for renewal', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('cycle processing fails when the holder has no funds → partnership suspended', async () => {
    // Activate with NO funding — cycle #1 will fail.
    const result = await activatePartnershipWithFunds({ fundHolder: 0 })
    // The activation captures the cycle-1 error but doesn't re-throw.
    expect(result.cycleError).not.toBeNull()
    expect(result.cycleError!.name).toMatch(/SubscriptionError|Error/)

    // The partnership should now be `suspended` (set by processCycle on InsufficientFundsError).
    const partnership = await db.partnership.findUniqueOrThrow({
      where: { id: result.partnership.id },
    })
    expect(partnership.state).toBe('suspended')
    expect(partnership.active).toBe(false)

    // The cycle should be `failed`.
    const cycle = await db.monthlyCycle.findUniqueOrThrow({
      where: { id: result.firstCycle!.id },
    })
    expect(cycle.state).toBe('failed')

    // Outbox events: MonthlyPaymentFailed + PartnershipSuspended.
    const events = await db.outboxEvent.findMany({
      where: {
        eventType: { in: ['MonthlyPaymentFailed', 'PartnershipSuspended'] },
      },
    })
    expect(events.length).toBeGreaterThanOrEqual(2)
  })

  it('renewing a partnership with insufficient balance throws InsufficientFundsForRenewalError', async () => {
    const r = await activatePartnershipWithFunds({ fundHolder: 1000 })
    // Mark the partnership expiring so `renew` is a legal transition.
    await db.partnership.update({
      where: { id: r.partnership.id },
      data: { state: 'expiring' },
    })
    // Drain the holder's wallet by withdrawing everything.
    await walletService.withdraw(
      r.partnership.holderId,
      900,
      CURRENCY,
      'stripe',
      newIdempotencyKey('drain'),
    )
    // Now renew should fail pre-check.
    await expect(
      subscriptionEngine.renew(r.partnership.id, 'test-regular-user'),
    ).rejects.toThrow(/insufficient/i)
  })
})

describe('subscriptions: getSchedule', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('returns all cycles with the distribution breakdown', async () => {
    const r = await activatePartnershipWithFunds({ duration: 'yearly' })
    const schedule = await subscriptionEngine.getSchedule(r.partnership.id)
    expect(schedule.partnershipId).toBe(r.partnership.id)
    expect(schedule.cycles.length).toBe(12)
    const first = schedule.cycles[0]!
    expect(first.distribution.platformFee).toBeCloseTo(first.grossAmount * 0.1, 5)
    expect(first.distribution.upkeepAmount).toBeCloseTo(first.grossAmount * 0.6, 5)
    expect(first.distribution.reserveAmount).toBeCloseTo(first.grossAmount * 0.15, 5)
    expect(first.distribution.escrowAmount).toBeCloseTo(first.grossAmount * 0.15, 5)
  })
})
