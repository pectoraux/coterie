/**
 * Core cross-aggregate event handlers — the embodiment of Coterie's business
 * rules that span aggregates. NO aggregate mutates another directly; instead
 * it appends a domain event to the outbox, and the handlers here react to
 * those events to drive downstream aggregates.
 *
 * Concurrency / safety:
 *  - Each handler is wrapped in `withIdempotency` keyed by
 *    `evt:<EventType>:<eventId>` so that a redelivered event (dispatcher
 *    crashed before marking `dispatched`, etc.) is a no-op.
 *  - Each handler body is also wrapped in try/catch so an unexpected error
 *    is logged and (for critical handlers) re-thrown so the dispatcher can
 *    mark the event failed and retry. Non-critical handlers swallow errors.
 *
 * Sibling-module dependencies:
 *  - `@/lib/domain-engine/subscription-engine` — creates MonthlyCycle rows.
 *  - `@/lib/notifications` — sends user notifications.
 *  - `@/lib/payment/wallet-service` — owns wallet ledger mutations (we only
 *    emit FundsReleased / FundsLocked events here; the wallet-service
 *    subscribes to those events elsewhere).
 *
 * These modules are built by other agents in parallel. We import them
 * dynamically inside try/catch so the app never crashes if a module is
 * temporarily missing.
 */

import { db } from '@/lib/db'
import type { PrismaTransaction } from './bus'
import { eventBus, type DispatchedEvent } from './bus'
import { withIdempotency } from './idempotency'

// ─────────────────────────────────────────────────────────────────────────────
// Sibling-module resolvers (dynamic import + graceful fallback)
// ─────────────────────────────────────────────────────────────────────────────

interface SubscriptionEngineLike {
  createFirstCycle?: (
    tx: PrismaTransaction,
    partnership: { id: string; startDate: Date | string; duration: string; pricePerCycle: number },
  ) => Promise<{ cycleId: string; cycleNumber: number; periodEnd: Date; grossAmount: number }>
  createNextCycle?: (
    tx: PrismaTransaction,
    partnershipId: string,
  ) => Promise<{ cycleId: string; cycleNumber: number; periodEnd: Date; grossAmount: number } | null>
}

let cachedSubEngine: SubscriptionEngineLike | null | undefined = undefined
async function getSubscriptionEngine(): Promise<SubscriptionEngineLike | null> {
  if (cachedSubEngine !== undefined) return cachedSubEngine
  try {
    const mod: any = await import('@/lib/domain-engine/subscription-engine')
    cachedSubEngine = (mod?.subscriptionEngine as SubscriptionEngineLike) ?? null
  } catch {
    cachedSubEngine = null
  }
  return cachedSubEngine
}

interface NotifyFn {
  (n: {
    userId: string
    channel?: string
    type: string
    title: string
    body: string
    data?: Record<string, unknown>
  }): Promise<unknown>
}

let cachedNotify: NotifyFn | null | undefined = undefined
async function getNotify(): Promise<NotifyFn | null> {
  if (cachedNotify !== undefined) return cachedNotify
  try {
    const mod: any = await import('@/lib/notifications')
    cachedNotify = typeof mod?.notify === 'function' ? (mod.notify as NotifyFn) : null
  } catch {
    cachedNotify = null
  }
  return cachedNotify
}

interface RatingEngineLike {
  getMonthlyAverage?: (
    rateeId: string,
    role: string,
    month: string,
  ) => Promise<number | null>
}

let cachedRatingEngine: RatingEngineLike | null | undefined = undefined
async function getRatingEngine(): Promise<RatingEngineLike | null> {
  if (cachedRatingEngine !== undefined) return cachedRatingEngine
  try {
    const mod: any = await import('@/lib/domain-engine/rating-engine')
    cachedRatingEngine = (mod?.ratingEngine as RatingEngineLike) ?? null
  } catch {
    cachedRatingEngine = null
  }
  return cachedRatingEngine
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function addMonths(d: Date, n: number): Date {
  const x = new Date(d)
  x.setMonth(x.getMonth() + n)
  return x
}

function currentMonthString(d: Date = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  return `${y}-${m}`
}

function logHandlerError(eventType: string, eventId: string, err: unknown): void {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  console.error(
    `[events] handler error eventType=${eventType} eventId=${eventId}: ${msg}`,
  )
}

interface RatingPayoutRow {
  rating: number
  payout: number // percentage 0-100
}

function parseRatingPayoutMap(s: string | null | undefined): RatingPayoutRow[] {
  if (!s) return []
  try {
    const v = JSON.parse(s)
    if (!Array.isArray(v)) return []
    return v
      .filter((r) => r && typeof r.rating === 'number' && typeof r.payout === 'number')
      .map((r) => ({ rating: r.rating, payout: r.payout }))
      .sort((a, b) => a.rating - b.rating)
  } catch {
    return []
  }
}

function payoutPctForRating(map: RatingPayoutRow[], rating: number): number {
  if (map.length === 0) return 0
  // Pick the highest rating row whose rating <= the actual rating.
  let chosen: RatingPayoutRow | null = null
  for (const row of map) {
    if (rating >= row.rating) chosen = row
    else break
  }
  if (chosen) return chosen.payout
  // Below the lowest tier → use the lowest tier's payout (floor).
  return map[0]?.payout ?? 0
}

/**
 * Create the first MonthlyCycle for a partnership using the subscription
 * engine if available, otherwise a minimal local stub. Always runs inside
 * the supplied transaction.
 */
async function createFirstCycle(
  tx: PrismaTransaction,
  partnership: {
    id: string
    startDate: Date | string
    duration: string
    pricePerCycle: number
  },
): Promise<{ cycleId: string; cycleNumber: number; periodEnd: Date; grossAmount: number }> {
  const engine = await getSubscriptionEngine()
  if (engine && typeof engine.createFirstCycle === 'function') {
    return engine.createFirstCycle(tx, partnership)
  }
  return createFirstCycleLocally(tx, partnership)
}

async function createFirstCycleLocally(
  tx: PrismaTransaction,
  partnership: {
    id: string
    startDate: Date | string
    duration: string
    pricePerCycle: number
  },
): Promise<{ cycleId: string; cycleNumber: number; periodEnd: Date; grossAmount: number }> {
  const config = await tx.appConfig.findUnique({ where: { id: 'singleton' } })
  const periodStart = new Date(partnership.startDate ?? Date.now())
  const months = partnership.duration === 'yearly' ? 12 : 1
  const periodEnd = addMonths(periodStart, months)
  const gross = partnership.pricePerCycle ?? 0

  const cycle = await tx.monthlyCycle.create({
    data: {
      partnershipId: partnership.id,
      cycleNumber: 1,
      periodStart,
      periodEnd,
      state: 'scheduled',
      grossAmount: gross,
      platformFee: (gross * (config?.platformFeePct ?? 10)) / 100,
      upkeepAmount: (gross * (config?.upkeepPct ?? 60)) / 100,
      reserveAmount: (gross * (config?.reservePct ?? 15)) / 100,
      escrowAmount: (gross * (config?.escrowPct ?? 15)) / 100,
      meetingRequired: true,
    },
  })
  return { cycleId: cycle.id, cycleNumber: 1, periodEnd, grossAmount: gross }
}

// ─────────────────────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * ApplicationAccepted → activate the partnership, create the first MonthlyCycle
 * via the subscription engine, and emit PartnershipActivated.
 */
async function handleApplicationAccepted(event: DispatchedEvent): Promise<void> {
  const p = event.payload as {
    applicationId?: string
    partnershipId?: string
    awardedSlots?: number
    pricePerCycle?: number
  }
  const partnershipId = p.partnershipId
  if (!partnershipId) {
    logHandlerError(event.eventType, event.eventId, new Error('missing partnershipId'))
    return
  }

  try {
    await withIdempotency(
      `evt:ApplicationAccepted:${event.eventId}`,
      'handleApplicationAccepted',
      async () => {
        await db.$transaction(async (tx) => {
          const partnership = await tx.partnership.findUnique({
            where: { id: partnershipId },
            include: { cycles: { select: { id: true }, take: 1 } },
          })
          if (!partnership) {
            throw new Error(`partnership not found: ${partnershipId}`)
          }
          // Activate (idempotent: if already active, just skip the update's effect).
          const updated = await tx.partnership.update({
            where: { id: partnership.id },
            data: {
              state: 'active',
              active: true,
              slots: p.awardedSlots ?? partnership.slots,
              pricePerCycle: p.pricePerCycle ?? partnership.pricePerCycle,
            },
          })

          // Create first cycle if none exists yet.
          if (!partnership.cycles || partnership.cycles.length === 0) {
            const cycle = await createFirstCycle(tx, {
              id: updated.id,
              startDate: updated.startDate,
              duration: updated.duration,
              pricePerCycle: updated.pricePerCycle,
            })
            // Emit MonthlyCycleCreated as a follow-on domain event.
            await eventBus.append(tx, {
              eventType: 'MonthlyCycleCreated',
              aggregateType: 'MonthlyCycle',
              aggregateId: cycle.cycleId,
              actorId: event.actorId,
              payload: {
                partnershipId: updated.id,
                cycleId: cycle.cycleId,
                cycleNumber: cycle.cycleNumber,
                periodEnd: cycle.periodEnd.toISOString(),
                grossAmount: cycle.grossAmount,
              },
              partnershipId: updated.id,
            })
          }

          // Emit PartnershipActivated.
          await eventBus.append(tx, {
            eventType: 'PartnershipActivated',
            aggregateType: 'Partnership',
            aggregateId: updated.id,
            actorId: event.actorId,
            payload: {
              partnershipId: updated.id,
              ownerId: updated.ownerId,
              holderId: updated.holderId,
              profileId: updated.profileId,
              duration: updated.duration,
              slots: updated.slots,
              pricePerCycle: updated.pricePerCycle,
              startDate: updated.startDate.toISOString(),
              endDate: updated.endDate.toISOString(),
            },
            partnershipId: updated.id,
          })
        })
        return { ok: true }
      },
      { actorId: event.actorId },
    )
  } catch (err) {
    logHandlerError(event.eventType, event.eventId, err)
    // Critical — re-throw so the dispatcher marks failed and retries.
    throw err
  }
}

/**
 * MeetingVerified → update the current MonthlyCycle's `meetingVerifiedAt`
 * and re-evaluate payout using the rating engine's monthly average for the
 * subscriber (holder).
 */
async function handleMeetingVerified(event: DispatchedEvent): Promise<void> {
  const p = event.payload as {
    meetingId?: string
    partnershipId?: string
    initiatorId?: string
    receiverId?: string
    distanceM?: number
    durationSec?: number
    proofHash?: string
  }
  const partnershipId = p.partnershipId
  if (!partnershipId) {
    logHandlerError(event.eventType, event.eventId, new Error('missing partnershipId'))
    return
  }

  try {
    await withIdempotency(
      `evt:MeetingVerified:${event.eventId}`,
      'handleMeetingVerified',
      async () => {
        await db.$transaction(async (tx) => {
          const partnership = await tx.partnership.findUnique({
            where: { id: partnershipId },
          })
          if (!partnership) {
            throw new Error(`partnership not found: ${partnershipId}`)
          }

          // Find the current cycle (latest scheduled/invoiced/paid/verifying).
          const cycle = await tx.monthlyCycle.findFirst({
            where: {
              partnershipId,
              state: { in: ['scheduled', 'invoiced', 'paid', 'verifying'] },
            },
            orderBy: { cycleNumber: 'desc' },
          })
          if (!cycle) {
            // No active cycle to update — log and bail (not an error).
            return
          }

          const month = currentMonthString(cycle.periodEnd ?? new Date())

          // Get the subscriber's (holder's) monthly average rating.
          let ratingAvg: number | null = null
          const engine = await getRatingEngine()
          if (engine && typeof engine.getMonthlyAverage === 'function') {
            try {
              ratingAvg = await engine.getMonthlyAverage(partnership.holderId, 'subscriber', month)
            } catch {
              ratingAvg = null
            }
          }
          if (ratingAvg == null) {
            // Fallback: compute locally from the Rating table.
            const ratings = await tx.rating.findMany({
              where: { rateeId: partnership.holderId, role: 'subscriber', month },
              select: { average: true },
            })
            if (ratings.length > 0) {
              ratingAvg =
                ratings.reduce((s, r) => s + (r.average ?? 0), 0) / ratings.length
            } else {
              ratingAvg = 5 // default to a perfect score if no ratings yet
            }
          }

          const config = await tx.appConfig.findUnique({ where: { id: 'singleton' } })
          const map = parseRatingPayoutMap(config?.ratingPayoutMap)
          const pct = payoutPctForRating(map, ratingAvg)
          const releaseable = cycle.upkeepAmount ?? 0
          const payoutReleased = (releaseable * pct) / 100
          const payoutLocked = Math.max(0, releaseable - payoutReleased)

          await tx.monthlyCycle.update({
            where: { id: cycle.id },
            data: {
              meetingVerifiedAt: new Date(),
              ratingAverage: ratingAvg,
              payoutReleased,
              payoutLocked,
              state: cycle.state === 'scheduled' ? 'verifying' : cycle.state,
            },
          })
        })
        return { ok: true }
      },
      { actorId: event.actorId },
    )
  } catch (err) {
    logHandlerError(event.eventType, event.eventId, err)
    throw err
  }
}

/**
 * DepositCompleted → send an in-app notification to the user.
 * Non-critical: notification failures are swallowed.
 */
async function handleDepositCompleted(event: DispatchedEvent): Promise<void> {
  const p = event.payload as {
    userId?: string
    walletId?: string
    amount?: number
    currency?: string
    paymentIntentId?: string
  }
  if (!p.userId) return

  try {
    await withIdempotency(
      `evt:DepositCompleted:${event.eventId}`,
      'handleDepositCompleted',
      async () => {
        const notify = await getNotify()
        if (!notify) {
          // No notification module yet — write a Notification row directly
          // so the user still sees the credit in-app.
          await db.notification.create({
            data: {
              userId: p.userId!,
              channel: 'in_app',
              type: 'deposit_completed',
              title: 'Deposit completed',
              body: `Your wallet has been credited with ${p.amount ?? 0} ${p.currency ?? 'tUSD'}.`,
              data: JSON.stringify({
                walletId: p.walletId,
                amount: p.amount,
                currency: p.currency,
                paymentIntentId: p.paymentIntentId,
              }),
              state: 'pending',
            },
          })
          return { ok: true }
        }
        await notify({
          userId: p.userId!,
          channel: 'in_app',
          type: 'deposit_completed',
          title: 'Deposit completed',
          body: `Your wallet has been credited with ${p.amount ?? 0} ${p.currency ?? 'tUSD'}.`,
          data: {
            walletId: p.walletId,
            amount: p.amount,
            currency: p.currency,
            paymentIntentId: p.paymentIntentId,
          },
        })
        return { ok: true }
      },
      { actorId: event.actorId },
    )
  } catch (err) {
    // Non-critical — swallow so a notification outage doesn't block dispatch.
    logHandlerError(event.eventType, event.eventId, err)
  }
}

/**
 * MonthlyPaymentCompleted → emit FundsReleased for the upkeep portion
 * (the wallet-service subscribes to FundsReleased and performs the actual
 * ledger credit to the owner's wallet).
 */
async function handleMonthlyPaymentCompleted(event: DispatchedEvent): Promise<void> {
  const p = event.payload as {
    partnershipId?: string
    cycleId?: string
    paymentIntentId?: string
    payoutReleased?: number
    payoutLocked?: number
  }
  const cycleId = p.cycleId
  if (!cycleId) {
    logHandlerError(event.eventType, event.eventId, new Error('missing cycleId'))
    return
  }

  try {
    await withIdempotency(
      `evt:MonthlyPaymentCompleted:${event.eventId}`,
      'handleMonthlyPaymentCompleted',
      async () => {
        await db.$transaction(async (tx) => {
          const cycle = await tx.monthlyCycle.findUnique({
            where: { id: cycleId },
            include: { partnership: true },
          })
          if (!cycle || !cycle.partnership) {
            throw new Error(`cycle not found: ${cycleId}`)
          }
          const ownerWallet = await tx.wallet.findFirst({
            where: { userId: cycle.partnership.ownerId, currency: 'tUSD' },
          })
          if (!ownerWallet) {
            // Cannot release funds without an owner wallet — log and skip.
            return
          }
          const releaseAmount = cycle.upkeepAmount ?? 0
          if (releaseAmount <= 0) return
          await eventBus.append(tx, {
            eventType: 'FundsReleased',
            aggregateType: 'Wallet',
            aggregateId: ownerWallet.id,
            actorId: event.actorId,
            payload: {
              walletId: ownerWallet.id,
              amount: releaseAmount,
              currency: 'tUSD',
              purpose: 'upkeep',
              refId: p.paymentIntentId ?? cycle.id,
            },
            partnershipId: cycle.partnershipId,
          })
        })
        return { ok: true }
      },
      { actorId: event.actorId },
    )
  } catch (err) {
    logHandlerError(event.eventType, event.eventId, err)
    throw err
  }
}

/**
 * LotteryCompleted → create a partnership for the winner (as the holder of
 * the lottery's target profile) and activate it, then emit PartnershipActivated.
 */
async function handleLotteryCompleted(event: DispatchedEvent): Promise<void> {
  const p = event.payload as {
    lotteryId?: string
    winnerId?: string
    totalPool?: number
    ticketsSold?: number
  }
  const lotteryId = p.lotteryId
  const winnerId = p.winnerId
  if (!lotteryId || !winnerId) {
    logHandlerError(event.eventType, event.eventId, new Error('missing lotteryId or winnerId'))
    return
  }

  try {
    await withIdempotency(
      `evt:LotteryCompleted:${event.eventId}`,
      'handleLotteryCompleted',
      async () => {
        await db.$transaction(async (tx) => {
          const lottery = await tx.lottery.findUnique({
            where: { id: lotteryId },
            include: { targetProfile: true },
          })
          if (!lottery) {
            throw new Error(`lottery not found: ${lotteryId}`)
          }
          if (!lottery.targetProfile) {
            // Nothing to subscribe the winner to — skip.
            return
          }
          // Idempotency: skip if a partnership already exists for this lottery+winner.
          // (Partnership has no lotteryId field; we use the applicationId slot is
          // unavailable. We instead check by profile+holder+created-after-lottery.)
          const existing = await tx.partnership.findFirst({
            where: {
              profileId: lottery.targetProfile.id,
              holderId: winnerId,
              // Heuristic: created since the lottery was created.
              createdAt: { gte: lottery.createdAt },
            },
            select: { id: true },
          })
          if (existing) return

          const startDate = new Date()
          const months = lottery.targetDuration === 'yearly' ? 12 : 1
          const endDate = addMonths(startDate, months)

          const partnership = await tx.partnership.create({
            data: {
              profileId: lottery.targetProfile.id,
              ownerId: lottery.targetProfile.ownerId,
              holderId: winnerId,
              applicationId: null,
              state: 'active',
              duration: lottery.targetDuration,
              slots: lottery.targetSlots,
              pricePerCycle: 0, // lottery prize — no further charge
              startDate,
              endDate,
              active: true,
            },
          })

          // First cycle (grossAmount = 0 since the prize is free).
          const cycle = await createFirstCycle(tx, {
            id: partnership.id,
            startDate: partnership.startDate,
            duration: partnership.duration,
            pricePerCycle: partnership.pricePerCycle,
          })

          await eventBus.append(tx, {
            eventType: 'MonthlyCycleCreated',
            aggregateType: 'MonthlyCycle',
            aggregateId: cycle.cycleId,
            actorId: event.actorId,
            payload: {
              partnershipId: partnership.id,
              cycleId: cycle.cycleId,
              cycleNumber: cycle.cycleNumber,
              periodEnd: cycle.periodEnd.toISOString(),
              grossAmount: cycle.grossAmount,
            },
            partnershipId: partnership.id,
          })

          await eventBus.append(tx, {
            eventType: 'PartnershipActivated',
            aggregateType: 'Partnership',
            aggregateId: partnership.id,
            actorId: event.actorId,
            payload: {
              partnershipId: partnership.id,
              ownerId: partnership.ownerId,
              holderId: partnership.holderId,
              profileId: partnership.profileId,
              duration: partnership.duration,
              slots: partnership.slots,
              pricePerCycle: partnership.pricePerCycle,
              startDate: partnership.startDate.toISOString(),
              endDate: partnership.endDate.toISOString(),
            },
            partnershipId: partnership.id,
          })
        })
        return { ok: true }
      },
      { actorId: event.actorId },
    )
  } catch (err) {
    logHandlerError(event.eventType, event.eventId, err)
    throw err
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Registration
// ─────────────────────────────────────────────────────────────────────────────

let coreRegistered = false

/**
 * Register the core cross-aggregate event handlers with the global eventBus.
 * Safe to call multiple times — subsequent calls are no-ops.
 */
export function registerCoreHandlers(): void {
  if (coreRegistered) return
  coreRegistered = true

  eventBus.register('ApplicationAccepted', handleApplicationAccepted)
  eventBus.register('MeetingVerified', handleMeetingVerified)
  eventBus.register('DepositCompleted', handleDepositCompleted)
  eventBus.register('MonthlyPaymentCompleted', handleMonthlyPaymentCompleted)
  eventBus.register('LotteryCompleted', handleLotteryCompleted)

  eventBus.markRegistered()
}

/** Exported for unit/admin inspection. */
export const coreHandlers = {
  handleApplicationAccepted,
  handleMeetingVerified,
  handleDepositCompleted,
  handleMonthlyPaymentCompleted,
  handleLotteryCompleted,
}
