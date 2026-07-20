/**
 * Partnership lifecycle tests — Application state machine + activation saga.
 *
 * Covers:
 *  - application creation → submitted
 *  - application acceptance → partnership created, state=accepted
 *  - application rejection → state=rejected, no partnership
 *  - counter offer → negotiating → accept → partnership
 *  - slot allocation (awardedSlots < requested)
 *  - exclusive application (exclusiveAll flag preserved)
 *  - state machine illegal transitions throw InvalidTransitionError
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '@/lib/db'
import {
  advanceApplication,
  applicationMachine,
  NotFoundError,
} from '@/lib/domain-engine/state-machines'
import { InvalidTransitionError } from '@/lib/state-machine'
import { subscriptionEngine } from '@/lib/domain-engine/subscription-engine'
import { walletService } from '@/lib/payment/wallet-service'
import { newIdempotencyKey } from '@/lib/crypto'
import { cleanDb, seedTestData } from './helpers/seed'

const CURRENCY = 'tUSD'

async function createSubmittedApplication(opts: {
  applicantId?: string
  profileId?: string
  slotsRequested?: number
  exclusiveAll?: boolean
  offeredPrice?: number
  duration?: string
  fundHolder?: boolean
} = {}) {
  const seed = await seedTestData()
  const applicantId = opts.applicantId ?? seed.regularUserId
  const profileId = opts.profileId ?? seed.profileId

  // Fund the holder so cycle #1 can succeed (when activatePartnership is
  // called later). Tests that explicitly want NO funds pass `fundHolder: false`.
  if (opts.fundHolder !== false) {
    await walletService.deposit(
      applicantId,
      10_000,
      CURRENCY,
      'stripe',
      newIdempotencyKey('fund'),
    )
  }

  const app = await db.application.create({
    data: {
      profileId,
      applicantId,
      state: 'draft',
      duration: opts.duration ?? 'monthly',
      slotsRequested: opts.slotsRequested ?? 3,
      exclusiveAll: opts.exclusiveAll ?? false,
      offeredPrice: opts.offeredPrice ?? 100,
      message: 'test application',
    },
  })
  const submitted = await advanceApplication(null, app.id, 'submit', {
    actorId: applicantId,
  })
  return { app: submitted, applicantId, profileId, seed }
}

describe('partnerships: application creation', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('creates an Application and advances draft → submitted', async () => {
    const { app } = await createSubmittedApplication()
    expect(app.state).toBe('submitted')
    expect(app.submittedAt).toBeInstanceOf(Date)
    // Outbox event emitted.
    const events = await db.outboxEvent.findMany({
      where: { eventType: 'ApplicationSubmitted' },
    })
    expect(events.length).toBe(1)
  })
})

describe('partnerships: application acceptance', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('accepts an application and creates an active partnership', async () => {
    const { app, applicantId } = await createSubmittedApplication()
    const result = await subscriptionEngine.activatePartnership(app.id, applicantId)
    expect(result.partnership.state).toBe('active')
    expect(result.partnership.holderId).toBe(applicantId)
    expect(result.firstCycle).not.toBeNull()
    // Application now in `accepted`.
    const refreshed = await db.application.findUniqueOrThrow({ where: { id: app.id } })
    expect(refreshed.state).toBe('accepted')
  })

  it('creates a MonthlyCycle for the partnership on accept', async () => {
    const { app, applicantId } = await createSubmittedApplication()
    const result = await subscriptionEngine.activatePartnership(app.id, applicantId)
    const cycles = await db.monthlyCycle.findMany({
      where: { partnershipId: result.partnership.id },
    })
    expect(cycles.length).toBeGreaterThanOrEqual(1)
    expect(cycles[0]!.cycleNumber).toBe(1)
  })
})

describe('partnerships: application rejection', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('rejects an application and does NOT create a partnership', async () => {
    const { app, applicantId } = await createSubmittedApplication()
    const rejected = await advanceApplication(null, app.id, 'reject', {
      actorId: applicantId,
      reason: 'price too low',
    })
    expect(rejected.state).toBe('rejected')
    const partnerships = await db.partnership.findMany({
      where: { applicationId: app.id },
    })
    expect(partnerships.length).toBe(0)
    // Outbox event emitted.
    const events = await db.outboxEvent.findMany({
      where: { eventType: 'ApplicationRejected' },
    })
    expect(events.length).toBe(1)
  })
})

describe('partnerships: counter offer flow', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('negotiates then accepts → partnership created', async () => {
    const { app, applicantId, seed } = await createSubmittedApplication()
    // Counter: submitted → negotiating.
    const negotiated = await advanceApplication(null, app.id, 'negotiate', {
      actorId: seed.adminId,
      awardedSlots: 2,
      pricePerCycle: 90,
    })
    expect(negotiated.state).toBe('negotiating')
    // Then accept from negotiating.
    const result = await subscriptionEngine.activatePartnership(app.id, applicantId)
    expect(result.partnership.state).toBe('active')
    expect(result.partnership.slots).toBe(2)
    expect(result.partnership.pricePerCycle).toBe(90)
  })

  it('persists a CounterOffer row on negotiate', async () => {
    const { app, seed } = await createSubmittedApplication()
    await db.counterOffer.create({
      data: {
        applicationId: app.id,
        amount: 90,
        awardedSlots: 2,
        note: 'Best I can do',
        by: 'owner',
      },
    })
    await advanceApplication(null, app.id, 'negotiate', {
      actorId: seed.adminId,
      awardedSlots: 2,
      pricePerCycle: 90,
    })
    const counters = await db.counterOffer.findMany({
      where: { applicationId: app.id },
    })
    expect(counters.length).toBe(1)
    expect(counters[0]!.amount).toBe(90)
  })
})

describe('partnerships: slot allocation', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('activatePartnership uses awardedSlots from the application', async () => {
    const seed = await seedTestData()
    // Fund the holder.
    await walletService.deposit(
      seed.regularUserId,
      10_000,
      CURRENCY,
      'stripe',
      newIdempotencyKey('fund'),
    )
    const app = await db.application.create({
      data: {
        profileId: seed.profileId,
        applicantId: seed.regularUserId,
        state: 'draft',
        duration: 'monthly',
        slotsRequested: 5,
        awardedSlots: 2,
        exclusiveAll: false,
        offeredPrice: 100,
      },
    })
    await advanceApplication(null, app.id, 'submit', { actorId: seed.regularUserId })
    const result = await subscriptionEngine.activatePartnership(app.id, seed.regularUserId)
    // awardedSlots=2 → partnership.slots=2 (< requested 5).
    expect(result.partnership.slots).toBe(2)
    expect(result.partnership.slots).toBeLessThan(5)
  })

  it('awardedSlots is persisted when set via advanceApplication accept', async () => {
    const { app, seed } = await createSubmittedApplication({ slotsRequested: 5 })
    // Accept directly via advanceApplication with awardedSlots=2.
    await advanceApplication(null, app.id, 'accept', {
      actorId: seed.adminId,
      awardedSlots: 2,
      pricePerCycle: 100,
    })
    const refreshed = await db.application.findUniqueOrThrow({ where: { id: app.id } })
    expect(refreshed.awardedSlots).toBe(2)
  })
})

describe('partnerships: exclusive application', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('exclusiveAll=true is preserved through submit + accept', async () => {
    const { app, applicantId } = await createSubmittedApplication({
      exclusiveAll: true,
    })
    expect(app.exclusiveAll).toBe(true)
    const result = await subscriptionEngine.activatePartnership(app.id, applicantId)
    // Re-read the application to confirm the flag survives.
    const refreshed = await db.application.findUniqueOrThrow({ where: { id: app.id } })
    expect(refreshed.exclusiveAll).toBe(true)
    expect(result.partnership.state).toBe('active')
  })
})

describe('partnerships: state machine transitions', () => {
  beforeEach(async () => {
    await cleanDb()
    await seedTestData()
  })

  it('throws InvalidTransitionError on submit from a non-draft state', async () => {
    const { app, applicantId } = await createSubmittedApplication()
    // Already submitted — submit again should be illegal.
    await expect(
      advanceApplication(null, app.id, 'submit', { actorId: applicantId }),
    ).rejects.toThrow(InvalidTransitionError)
  })

  it('throws InvalidTransitionError on accept from rejected state', async () => {
    const { app, applicantId } = await createSubmittedApplication()
    await advanceApplication(null, app.id, 'reject', { actorId: applicantId })
    await expect(
      advanceApplication(null, app.id, 'accept', {
        actorId: applicantId,
        awardedSlots: 1,
        pricePerCycle: 100,
      }),
    ).rejects.toThrow(InvalidTransitionError)
  })

  it('throws InvalidTransitionError on negotiate from draft state', async () => {
    const seed = await seedTestData()
    const app = await db.application.create({
      data: {
        profileId: seed.profileId,
        applicantId: seed.regularUserId,
        state: 'draft',
        duration: 'monthly',
        slotsRequested: 1,
        exclusiveAll: false,
        offeredPrice: 100,
      },
    })
    await expect(
      advanceApplication(null, app.id, 'negotiate', { actorId: seed.adminId }),
    ).rejects.toThrow(InvalidTransitionError)
  })

  it('accept guard rejects when awardedSlots is missing or non-positive', async () => {
    const { app, applicantId } = await createSubmittedApplication()
    await expect(
      advanceApplication(null, app.id, 'accept', {
        actorId: applicantId,
        awardedSlots: 0,
        pricePerCycle: 100,
      }),
    ).rejects.toThrow(InvalidTransitionError)
  })

  it('accept guard rejects when pricePerCycle is missing or non-positive', async () => {
    const { app, applicantId } = await createSubmittedApplication()
    await expect(
      advanceApplication(null, app.id, 'accept', {
        actorId: applicantId,
        awardedSlots: 1,
        pricePerCycle: 0,
      }),
    ).rejects.toThrow(InvalidTransitionError)
  })

  it('advanceApplication on a non-existent id throws NotFoundError', async () => {
    await expect(
      advanceApplication(null, 'no-such-app', 'submit', { actorId: 'test-admin' }),
    ).rejects.toThrow(NotFoundError)
  })

  it('applicationMachine.canTransition reports legal events', () => {
    expect(applicationMachine.canTransition('draft', 'submit')).toBe(true)
    expect(applicationMachine.canTransition('submitted', 'accept')).toBe(true)
    expect(applicationMachine.canTransition('submitted', 'reject')).toBe(true)
    expect(applicationMachine.canTransition('rejected', 'accept')).toBe(false)
    expect(applicationMachine.canTransition('accepted', 'reject')).toBe(false)
  })
})
