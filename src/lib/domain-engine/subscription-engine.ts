/**
 * Subscription Engine — the domain engine that owns the partnership lifecycle
 * and the monthly billing cycle.
 *
 * Responsibilities:
 *  - `createSchedule` — generate `MonthlyCycle` + `PaymentSchedule` rows for the
 *    full duration of a partnership, computing the revenue distribution
 *    (platformFee / upkeep / reserve / escrow) from `AppConfig` percentages.
 *  - `activatePartnership` — the saga entry point: accepts an Application,
 *    creates the Partnership, creates the schedule, and immediately processes
 *    cycle #1 (invoice → wallet transfer holder→owner → split into
 *    platform/upkeep/reserve/escrow).
 *  - `processCycle` — process a scheduled cycle: invoice → charge holder wallet
 *    → split → lock reserve+escrow+upkeep on owner. On insufficient funds,
 *    mark the cycle `failed` and suspend the partnership.
 *  - `renew` — extend the partnership and append new cycles.
 *  - `terminate` — end the partnership and release remaining escrow.
 *  - `applyMonthlyPayout` — release the rating-based portion of upkeep from
 *    locked → withdrawable (called by the MeetingVerified / RatingSubmitted
 *    handler).
 *  - `upgrade` / `downgrade` — adjust slots (effective on the next cycle).
 *  - `getSchedule` — read the cycle breakdown.
 *
 * Conventions:
 *  - Every mutation is wrapped in `db.$transaction`.
 *  - All money movement goes through `walletService` (never touches `Wallet`
 *    rows directly).
 *  - Outbox events are appended inside the same transaction as the state
 *    change (transactional outbox pattern).
 *  - Audit logs are written for every significant action.
 *  - Idempotent where applicable (application idempotencyKey, cycle state
 *    guards, wallet-service idempotency keys).
 *
 * NOTE on atomicity: the wallet-service methods (`transfer`, `lockFunds`,
 * `releaseFunds`) each open their own `db.$transaction` internally — they
 * cannot be nested inside another transaction. Therefore `processCycle` is
 * structured as: (1) atomic invoice transition → (2) wallet operations
 * (each idempotent via derived keys) → (3) atomic completion transition. A
 * failure between steps is recoverable because the wallet operations are
 * idempotent — a retry of `processCycle` will skip the invoiced cycle's
 * re-invoicing and replay the idempotent wallet ops.
 */

import { db } from '@/lib/db'
import type { PrismaTransaction } from '@/lib/events/bus'
import { eventBus } from '@/lib/events/bus'
import { walletService } from '@/lib/payment/wallet-service'
import { InsufficientFundsError } from '@/lib/payment/errors'
import { auditLog } from '@/lib/audit'

// ─────────────────────────────────────────────────────────────────────────────
// Typed errors
// ─────────────────────────────────────────────────────────────────────────────

export interface SubscriptionErrorOptions {
  code?: string
  statusCode?: number
  details?: Record<string, unknown>
  cause?: unknown
}

/** Base class for every subscription-engine failure. */
export class SubscriptionError extends Error {
  readonly code: string
  readonly statusCode: number
  readonly details?: Record<string, unknown>
  readonly cause?: unknown

  constructor(message: string, opts?: SubscriptionErrorOptions) {
    super(message)
    this.name = 'SubscriptionError'
    this.code = opts?.code ?? 'SUBSCRIPTION_ERROR'
    this.statusCode = opts?.statusCode ?? 500
    this.details = opts?.details
    this.cause = opts?.cause
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

/**
 * Thrown when a partnership cannot be renewed because the holder's wallet
 * cannot cover the next cycle's gross amount.
 */
export class InsufficientFundsForRenewalError extends SubscriptionError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, {
      code: 'INSUFFICIENT_FUNDS_FOR_RENEWAL',
      statusCode: 422,
      details,
    })
    this.name = 'InsufficientFundsForRenewalError'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Constants & helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Fixed id for the platform treasury user (lazily created). */
const TREASURY_USER_ID = 'treasury_system'
const TREASURY_EMAIL = 'treasury@coterie.app'
const TREASURY_HANDLE = 'treasury'

const CURRENCY = 'tUSD'

interface RatingPayoutRow {
  rating: number
  payout: number // percentage 0-100
}

function addMonths(d: Date, n: number): Date {
  const x = new Date(d)
  x.setMonth(x.getMonth() + n)
  return x
}

function monthsBetween(start: Date, end: Date): number {
  const months =
    (end.getFullYear() - start.getFullYear()) * 12 +
    (end.getMonth() - start.getMonth())
  return Math.max(1, months)
}

function currentMonthString(d: Date = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  return `${y}-${m}`
}

function parseRatingPayoutMap(s: string | null | undefined): RatingPayoutRow[] {
  if (!s) return []
  try {
    const v = JSON.parse(s)
    if (!Array.isArray(v)) return []
    return v
      .filter(
        (r: any) => r && typeof r.rating === 'number' && typeof r.payout === 'number',
      )
      .map((r: any) => ({ rating: r.rating, payout: r.payout }))
      .sort((a: RatingPayoutRow, b: RatingPayoutRow) => a.rating - b.rating)
  } catch {
    return []
  }
}

/**
 * Compute the payout percentage for a (possibly fractional) rating average,
 * using linear interpolation between the discrete tiers in the
 * `AppConfig.ratingPayoutMap`.
 *
 * Default tiers: 1⭐→40%, 2⭐→50%, 3⭐→60%, 4⭐→70%, 5⭐→80%.
 * For a 4.5 average, interpolates between 4 (70%) and 5 (80%) → 75%.
 */
function payoutPctForRating(map: RatingPayoutRow[], rating: number): number {
  if (map.length === 0) return 0
  const r = Math.max(0, Math.min(5, rating))
  // Below the lowest tier → floor.
  if (r <= map[0]!.rating) return map[0]!.payout
  // Above the highest tier → ceiling.
  if (r >= map[map.length - 1]!.rating) return map[map.length - 1]!.payout
  // Find the bracket [lo, hi] that contains r.
  for (let i = 0; i < map.length - 1; i++) {
    const lo = map[i]!
    const hi = map[i + 1]!
    if (r >= lo.rating && r <= hi.rating) {
      const t = (r - lo.rating) / (hi.rating - lo.rating)
      return lo.payout + t * (hi.payout - lo.payout)
    }
  }
  return map[map.length - 1]!.payout
}

/**
 * Lazily create (or find) the platform treasury user. The treasury is the
 * sink for platform fees extracted from each cycle's gross.
 */
async function ensureTreasuryUser(): Promise<string> {
  const byId = await db.user.findUnique({ where: { id: TREASURY_USER_ID } })
  if (byId) return byId.id
  const byEmail = await db.user.findUnique({ where: { email: TREASURY_EMAIL } })
  if (byEmail) return byEmail.id
  try {
    await db.user.create({
      data: {
        id: TREASURY_USER_ID,
        email: TREASURY_EMAIL,
        name: 'Platform Treasury',
        handle: TREASURY_HANDLE,
        role: 'ADMIN',
      },
    })
    return TREASURY_USER_ID
  } catch {
    const again = await db.user.findUnique({ where: { email: TREASURY_EMAIL } })
    return again?.id ?? TREASURY_USER_ID
  }
}

interface CycleDistribution {
  grossAmount: number
  platformFee: number
  upkeepAmount: number
  reserveAmount: number
  escrowAmount: number
}

// ─────────────────────────────────────────────────────────────────────────────
// SubscriptionEngine
// ─────────────────────────────────────────────────────────────────────────────

class SubscriptionEngine {
  // ─────────────────────────────────────────────────────────────────────────
  // createSchedule
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Generate `MonthlyCycle` + `PaymentSchedule` rows for the full duration of
   * a partnership. Computes the per-cycle revenue distribution from
   * `AppConfig` percentages. Emits `MonthlyCycleCreated` per cycle.
   *
   * Idempotent: if cycles already exist for the partnership, returns them
   * without creating duplicates.
   */
  async createSchedule(
    partnershipId: string,
    tx?: PrismaTransaction,
  ): Promise<{
    cycles: Array<{
      id: string
      cycleNumber: number
      periodStart: Date
      periodEnd: Date
      grossAmount: number
      platformFee: number
      upkeepAmount: number
      reserveAmount: number
      escrowAmount: number
      state: string
    }>
  }> {
    const run = async (t: PrismaTransaction) => {
      const partnership = await t.partnership.findUnique({
        where: { id: partnershipId },
        include: { profile: true },
      })
      if (!partnership) {
        throw new SubscriptionError('Partnership not found.', {
          code: 'PARTNERSHIP_NOT_FOUND',
          statusCode: 404,
          details: { partnershipId },
        })
      }

      // Idempotency: return existing cycles if already created.
      const existing = await t.monthlyCycle.findMany({
        where: { partnershipId },
        orderBy: { cycleNumber: 'asc' },
      })
      if (existing.length > 0) {
        return {
          cycles: existing.map((c) => ({
            id: c.id,
            cycleNumber: c.cycleNumber,
            periodStart: c.periodStart,
            periodEnd: c.periodEnd,
            grossAmount: c.grossAmount,
            platformFee: c.platformFee,
            upkeepAmount: c.upkeepAmount,
            reserveAmount: c.reserveAmount,
            escrowAmount: c.escrowAmount,
            state: c.state,
          })),
        }
      }

      const config = await t.appConfig.findUnique({ where: { id: 'singleton' } })
      const platformFeePct = config?.platformFeePct ?? 10
      const upkeepPct = config?.upkeepPct ?? 60
      const reservePct = config?.reservePct ?? 15
      const escrowPct = config?.escrowPct ?? 15

      const start = partnership.startDate
      const end = partnership.endDate
      const totalCycles =
        partnership.duration === 'yearly'
          ? 12
          : monthsBetween(start, end)

      const slots = partnership.slots
      const monthlyGross =
        partnership.duration === 'yearly'
          ? ((partnership.profile?.yearlyPrice ?? 0) * slots) / 12
          : partnership.pricePerCycle * slots

      const dist: CycleDistribution = {
        grossAmount: monthlyGross,
        platformFee: (monthlyGross * platformFeePct) / 100,
        upkeepAmount: (monthlyGross * upkeepPct) / 100,
        reserveAmount: (monthlyGross * reservePct) / 100,
        escrowAmount: (monthlyGross * escrowPct) / 100,
      }

      const cycles: Array<{
        id: string
        cycleNumber: number
        periodStart: Date
        periodEnd: Date
        grossAmount: number
        platformFee: number
        upkeepAmount: number
        reserveAmount: number
        escrowAmount: number
        state: string
      }> = []

      for (let i = 1; i <= totalCycles; i++) {
        const periodStart = addMonths(start, i - 1)
        const periodEnd = addMonths(start, i)
        const cycle = await t.monthlyCycle.create({
          data: {
            partnershipId,
            cycleNumber: i,
            periodStart,
            periodEnd,
            state: 'scheduled',
            grossAmount: dist.grossAmount,
            platformFee: dist.platformFee,
            upkeepAmount: dist.upkeepAmount,
            reserveAmount: dist.reserveAmount,
            escrowAmount: dist.escrowAmount,
            meetingRequired: true,
          },
        })

        await t.paymentSchedule.create({
          data: {
            partnershipId,
            scheduledFor: periodStart,
            amount: dist.grossAmount,
            currency: CURRENCY,
            status: 'scheduled',
          },
        })

        cycles.push({
          id: cycle.id,
          cycleNumber: i,
          periodStart,
          periodEnd,
          grossAmount: dist.grossAmount,
          platformFee: dist.platformFee,
          upkeepAmount: dist.upkeepAmount,
          reserveAmount: dist.reserveAmount,
          escrowAmount: dist.escrowAmount,
          state: cycle.state,
        })

        await eventBus.append(t, {
          eventType: 'MonthlyCycleCreated',
          aggregateType: 'MonthlyCycle',
          aggregateId: cycle.id,
          actorId: null,
          payload: {
            partnershipId,
            cycleId: cycle.id,
            cycleNumber: i,
            periodEnd: periodEnd.toISOString(),
            grossAmount: dist.grossAmount,
          },
          partnershipId,
        })
      }

      return { cycles }
    }

    return tx ? run(tx) : db.$transaction(run)
  }

  // ─────────────────────────────────────────────────────────────────────────
  // activatePartnership
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * The partnership-activation saga. Inside a transaction:
   *  - advance Application → `accepted`,
   *  - create the Partnership (`pending_activation` → `active`),
   *  - increment `profile.activePartners`,
   *  - create the full schedule (`createSchedule`),
   *  - emit `PartnershipActivated` + `MonthlyCycleCreated` per cycle.
   *
   * After the transaction commits, immediately process cycle #1 (invoice →
   * wallet transfer holder→owner → split into platform/upkeep/reserve/escrow).
   *
   * Idempotent on the application: if a partnership already exists for this
   * application, returns it with the first cycle (and re-processes cycle #1
   * if it hasn't been paid yet).
   */
  async activatePartnership(
    applicationId: string,
    actorId: string,
    tx?: PrismaTransaction,
  ): Promise<{
    partnership: {
      id: string
      ownerId: string
      holderId: string
      profileId: string
      state: string
      duration: string
      slots: number
      pricePerCycle: number
      startDate: Date
      endDate: Date
    }
    firstCycle: {
      id: string
      cycleNumber: number
      state: string
      grossAmount: number
    } | null
    /** Present only if cycle #1 processing failed (e.g. insufficient funds). */
    cycleError: { message: string; name: string } | null
  }> {
    // Step 1 — accept application + create partnership + schedule (atomic).
    const step1 = async (t: PrismaTransaction) => {
      // Idempotency: a partnership may already exist for this application.
      const existingPartnership = await t.partnership.findUnique({
        where: { applicationId },
      })
      if (existingPartnership) {
        const firstCycle = await t.monthlyCycle.findFirst({
          where: { partnershipId: existingPartnership.id },
          orderBy: { cycleNumber: 'asc' },
        })
        return {
          partnership: existingPartnership,
          firstCycle,
          alreadyExisted: true,
        }
      }

      const app = await t.application.findUnique({
        where: { id: applicationId },
        include: { profile: true },
      })
      if (!app) {
        throw new SubscriptionError('Application not found.', {
          code: 'APPLICATION_NOT_FOUND',
          statusCode: 404,
          details: { applicationId },
        })
      }
      if (app.state === 'accepted' || app.state === 'rejected') {
        throw new SubscriptionError(
          `Application is already ${app.state}; cannot activate.`,
          {
            code: 'APPLICATION_ALREADY_DECIDED',
            statusCode: 409,
            details: { applicationId, state: app.state },
          },
        )
      }

      // Advance application → accepted.
      await t.application.update({
        where: { id: applicationId },
        data: { state: 'accepted', decidedAt: new Date() },
      })

      const slots = app.awardedSlots ?? app.slotsRequested ?? 1
      const pricePerCycle =
        app.offeredPrice ??
        (app.duration === 'yearly'
          ? app.profile?.yearlyPrice ?? 0
          : app.profile?.monthlyPrice ?? 0)
      const startDate = new Date()
      const months = app.duration === 'yearly' ? 12 : 1
      const endDate = addMonths(startDate, months)

      // Create partnership in `pending_activation`, then transition to `active`.
      const created = await t.partnership.create({
        data: {
          profileId: app.profileId,
          ownerId: app.profile!.ownerId,
          holderId: app.applicantId,
          applicationId: app.id,
          state: 'pending_activation',
          duration: app.duration,
          slots,
          pricePerCycle,
          startDate,
          endDate,
          active: false,
        },
      })

      const partnership = await t.partnership.update({
        where: { id: created.id },
        data: { state: 'active', active: true },
      })

      // Increment profile.activePartners.
      await t.profile.update({
        where: { id: app.profileId },
        data: { activePartners: { increment: 1 } },
      })

      // Create the full schedule.
      const schedule = await this.createSchedule(partnership.id, t)

      // Emit PartnershipActivated.
      await eventBus.append(t, {
        eventType: 'PartnershipActivated',
        aggregateType: 'Partnership',
        aggregateId: partnership.id,
        actorId,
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
        applicationId,
      })

      await auditLog({
        action: 'partnership.activate',
        entityType: 'Partnership',
        entityId: partnership.id,
        actorId,
        after: {
          applicationId,
          partnershipId: partnership.id,
          state: 'active',
          slots,
          pricePerCycle,
          duration: partnership.duration,
        },
        tx: t,
      })

      return {
        partnership,
        firstCycle: schedule.cycles[0] ?? null,
        alreadyExisted: false,
      }
    }

    const result = tx ? await step1(tx) : await db.$transaction(step1)

    // Step 2 — process cycle #1 (wallet operations, each in its own tx).
    // Only when not inside a caller-supplied transaction: the wallet-service
    // opens its own transactions and needs the cycle row to be committed &
    // visible.
    let cycle1Error: Error | null = null
    if (result.firstCycle && !tx) {
      try {
        await this.processCycle(result.firstCycle.id, actorId)
      } catch (err) {
        // Cycle #1 processing failure (e.g. insufficient funds) does not
        // unwind the partnership activation — the partnership exists, but
        // cycle #1 may be `failed` and the partnership may be `suspended`
        // (set by `processCycle`). We capture the error and re-fetch the
        // current state so the returned `{ partnership, firstCycle }` is
        // accurate; the caller can inspect `firstCycle.state` / re-throw.
        cycle1Error = err instanceof Error ? err : new Error(String(err))
      }
    }

    // Re-fetch the current state (processCycle may have suspended the
    // partnership or marked the cycle failed).
    const current = await db.partnership.findUnique({
      where: { id: result.partnership.id },
    })
    const currentCycle = result.firstCycle
      ? await db.monthlyCycle.findUnique({
          where: { id: result.firstCycle.id },
          select: { id: true, cycleNumber: true, state: true, grossAmount: true },
        })
      : null

    return {
      partnership: {
        id: (current ?? result.partnership).id,
        ownerId: (current ?? result.partnership).ownerId,
        holderId: (current ?? result.partnership).holderId,
        profileId: (current ?? result.partnership).profileId,
        state: current?.state ?? result.partnership.state,
        duration: (current ?? result.partnership).duration,
        slots: (current ?? result.partnership).slots,
        pricePerCycle: (current ?? result.partnership).pricePerCycle,
        startDate: (current ?? result.partnership).startDate,
        endDate: (current ?? result.partnership).endDate,
      },
      firstCycle: currentCycle
        ? {
            id: currentCycle.id,
            cycleNumber: currentCycle.cycleNumber,
            state: currentCycle.state,
            grossAmount: currentCycle.grossAmount,
          }
        : null,
      cycleError: cycle1Error
        ? {
            message: cycle1Error.message,
            name: cycle1Error.name,
          }
        : null,
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // processCycle
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Process a scheduled cycle: invoice → charge holder wallet (transfer to
   * owner + platform fee to treasury + reserve/escrow/upkeep locked on owner)
   * → mark paid. If the holder has insufficient funds, mark the cycle
   * `failed`, emit `MonthlyPaymentFailed`, and suspend the partnership.
   *
   * Atomicity: the invoice transition and the completion transition are each
   * wrapped in `db.$transaction`; the wallet operations in between are each
   * idempotent (derived keys) and run in their own transactions. A failure
   * between steps is recoverable by re-invoking `processCycle`.
   */
  async processCycle(
    cycleId: string,
    actorId?: string,
  ): Promise<{
    cycleId: string
    state: string
    paymentIntentId?: string
  }> {
    // Step 1 — invoice transition (atomic).
    const invoiced = await db.$transaction(async (t) => {
      const cycle = await t.monthlyCycle.findUnique({
        where: { id: cycleId },
        include: { partnership: true },
      })
      if (!cycle || !cycle.partnership) {
        throw new SubscriptionError('Cycle not found.', {
          code: 'CYCLE_NOT_FOUND',
          statusCode: 404,
          details: { cycleId },
        })
      }

      // Idempotency: already paid/completed → no-op.
      if (cycle.state === 'paid' || cycle.state === 'completed') {
        return { cycle, partnership: cycle.partnership, skip: true }
      }
      // If already invoiced, proceed to wallet ops (retry path).
      if (cycle.state !== 'invoiced') {
        await t.monthlyCycle.update({
          where: { id: cycleId },
          data: { state: 'invoiced' },
        })
        await eventBus.append(t, {
          eventType: 'MonthlyPaymentCreated',
          aggregateType: 'MonthlyPayment',
          aggregateId: cycleId,
          actorId: actorId ?? null,
          payload: {
            partnershipId: cycle.partnershipId,
            cycleId,
            paymentIntentId: '',
            amount: cycle.grossAmount,
          },
          partnershipId: cycle.partnershipId,
        })
      }
      return { cycle, partnership: cycle.partnership, skip: false }
    })

    if (invoiced.skip) {
      return { cycleId, state: invoiced.cycle.state }
    }

    const { cycle, partnership } = invoiced

    // Step 2 — wallet operations (each idempotent, each its own tx).
    try {
      const treasuryId = await ensureTreasuryUser()

      // (a) Transfer the full gross from holder → owner.
      const transferResult = await walletService.transfer(
        partnership.holderId,
        partnership.ownerId,
        cycle.grossAmount,
        CURRENCY,
        'subscription',
        `sub:${cycle.id}:transfer`,
        actorId,
      )

      // (b) Move the platform fee from owner → treasury.
      if (cycle.platformFee > 0) {
        await walletService.transfer(
          partnership.ownerId,
          treasuryId,
          cycle.platformFee,
          CURRENCY,
          'fee',
          `sub:${cycle.id}:fee`,
          actorId,
        )
      }

      // (c) Lock upkeep on owner (pending the monthly rating → released by
      //     `applyMonthlyPayout`). The task description mentions
      //     `walletService.creditUpkeep` for crediting upkeep to the owner;
      //     functionally `lockFunds` allocates the upkeep to the owner's
      //     wallet as locked, and `applyMonthlyPayout` will release the
      //     rated portion via `releaseFunds` (which moves locked → free,
      //     emitting `FundsReleased`). `creditUpkeep` mints new tokens
      //     (unbalanced for this flow) and is reserved for platform-held
      //     payouts in other flows.
      if (cycle.upkeepAmount > 0) {
        await walletService.lockFunds(
          partnership.ownerId,
          cycle.upkeepAmount,
          CURRENCY,
          'upkeep',
          cycle.id,
        )
      }

      // (d) Lock reserve on owner.
      if (cycle.reserveAmount > 0) {
        await walletService.lockFunds(
          partnership.ownerId,
          cycle.reserveAmount,
          CURRENCY,
          'reserve',
          cycle.id,
        )
      }

      // (e) Lock escrow on owner.
      if (cycle.escrowAmount > 0) {
        await walletService.lockFunds(
          partnership.ownerId,
          cycle.escrowAmount,
          CURRENCY,
          'escrow',
          cycle.id,
        )
      }

      // Step 3 — completion transition (atomic).
      await db.$transaction(async (t) => {
        await t.monthlyCycle.update({
          where: { id: cycleId },
          data: {
            state: 'paid',
            processedAt: new Date(),
            paymentIntentId: transferResult.intentId,
            payoutReleased: 0,
            payoutLocked: cycle.upkeepAmount,
          },
        })
        await eventBus.append(t, {
          eventType: 'MonthlyPaymentCompleted',
          aggregateType: 'MonthlyPayment',
          aggregateId: cycleId,
          actorId: actorId ?? null,
          payload: {
            partnershipId: partnership.id,
            cycleId,
            paymentIntentId: transferResult.intentId,
            payoutReleased: 0,
            payoutLocked: cycle.upkeepAmount,
          },
          partnershipId: partnership.id,
        })
        await auditLog({
          action: 'subscription.cycle.processed',
          entityType: 'MonthlyCycle',
          entityId: cycleId,
          actorId: actorId ?? null,
          after: {
            state: 'paid',
            grossAmount: cycle.grossAmount,
            paymentIntentId: transferResult.intentId,
          },
          tx: t,
        })
      })

      return { cycleId, state: 'paid', paymentIntentId: transferResult.intentId }
    } catch (err) {
      // Failure path — mark cycle failed + suspend partnership (atomic).
      if (err instanceof InsufficientFundsError) {
        await db.$transaction(async (t) => {
          await t.monthlyCycle.update({
            where: { id: cycleId },
            data: { state: 'failed', processedAt: new Date() },
          })
          await t.partnership.update({
            where: { id: partnership.id },
            data: { state: 'suspended', active: false },
          })
          await eventBus.append(t, {
            eventType: 'MonthlyPaymentFailed',
            aggregateType: 'MonthlyPayment',
            aggregateId: cycleId,
            actorId: actorId ?? null,
            payload: {
              partnershipId: partnership.id,
              cycleId,
              reason: 'insufficient_funds',
              error: err.message,
            },
            partnershipId: partnership.id,
          })
          await eventBus.append(t, {
            eventType: 'PartnershipSuspended',
            aggregateType: 'Partnership',
            aggregateId: partnership.id,
            actorId: actorId ?? null,
            payload: {
              partnershipId: partnership.id,
              reason: 'insufficient_funds_for_cycle',
            },
            partnershipId: partnership.id,
          })
          await auditLog({
            action: 'subscription.cycle.failed',
            entityType: 'MonthlyCycle',
            entityId: cycleId,
            actorId: actorId ?? null,
            outcome: 'failure',
            reason: `insufficient_funds: ${err.message}`,
            after: { state: 'failed', partnershipState: 'suspended' },
            tx: t,
          })
        })
        throw new SubscriptionError(
          `Cycle ${cycleId} failed: holder has insufficient funds.`,
          {
            code: 'CYCLE_INSUFFICIENT_FUNDS',
            statusCode: 422,
            details: { cycleId, partnershipId: partnership.id },
            cause: err,
          },
        )
      }
      // Non-insufficient-funds error — re-throw (cycle stays `invoiced`,
      // retryable).
      throw err instanceof SubscriptionError
        ? err
        : new SubscriptionError(
            `Cycle ${cycleId} processing failed: ${
              err instanceof Error ? err.message : String(err)
            }`,
            {
              code: 'CYCLE_PROCESSING_ERROR',
              statusCode: 500,
              details: { cycleId },
              cause: err,
            },
          )
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // renew
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Renew a partnership: advance `renewing` → `active`, extend `endDate`,
   * append new `MonthlyCycle` rows continuing the cycle-number sequence, and
   * process the first new cycle. Emits `SubscriptionRenewed`.
   *
   * If the holder's wallet cannot cover the first new cycle's gross, throws
   * `InsufficientFundsForRenewalError` and leaves the partnership in its
   * current state (no extension).
   */
  async renew(
    partnershipId: string,
    actorId?: string,
  ): Promise<{
    partnershipId: string
    newEndDate: Date
    newCycles: Array<{ id: string; cycleNumber: number; state: string }>
  }> {
    // Pre-check: holder must have enough free balance for the next cycle.
    const partnership0 = await db.partnership.findUnique({
      where: { id: partnershipId },
      include: { profile: true, cycles: { orderBy: { cycleNumber: 'desc' }, take: 1 } },
    })
    if (!partnership0) {
      throw new SubscriptionError('Partnership not found.', {
        code: 'PARTNERSHIP_NOT_FOUND',
        statusCode: 404,
        details: { partnershipId },
      })
    }
    if (
      partnership0.state === 'terminated' ||
      partnership0.state === 'suspended'
    ) {
      throw new SubscriptionError(
        `Cannot renew a partnership in state '${partnership0.state}'.`,
        {
          code: 'PARTNERSHIP_NOT_RENEWABLE',
          statusCode: 409,
          details: { partnershipId, state: partnership0.state },
        },
      )
    }

    const slots = partnership0.slots
    const monthlyGross =
      partnership0.duration === 'yearly'
        ? ((partnership0.profile?.yearlyPrice ?? 0) * slots) / 12
        : partnership0.pricePerCycle * slots

    const balance = await walletService.getBalance(partnership0.holderId, CURRENCY)
    if (balance.balance < monthlyGross) {
      throw new InsufficientFundsForRenewalError(
        `Holder has insufficient free balance for renewal: have ${balance.balance} ${CURRENCY}, need ${monthlyGross}.`,
        {
          partnershipId,
          holderId: partnership0.holderId,
          available: balance.balance,
          required: monthlyGross,
        },
      )
    }

    const extensionMonths = partnership0.duration === 'yearly' ? 12 : 1
    const newEndDate = addMonths(partnership0.endDate, extensionMonths)
    const lastCycleNumber = partnership0.cycles[0]?.cycleNumber ?? 0
    const startCycleNumber = lastCycleNumber + 1

    // Atomic: transition state + extend endDate + append new cycles + emit.
    const result = await db.$transaction(async (t) => {
      // Mark renewing.
      await t.partnership.update({
        where: { id: partnershipId },
        data: { state: 'renewing' },
      })

      const config = await t.appConfig.findUnique({ where: { id: 'singleton' } })
      const platformFeePct = config?.platformFeePct ?? 10
      const upkeepPct = config?.upkeepPct ?? 60
      const reservePct = config?.reservePct ?? 15
      const escrowPct = config?.escrowPct ?? 15

      const dist: CycleDistribution = {
        grossAmount: monthlyGross,
        platformFee: (monthlyGross * platformFeePct) / 100,
        upkeepAmount: (monthlyGross * upkeepPct) / 100,
        reserveAmount: (monthlyGross * reservePct) / 100,
        escrowAmount: (monthlyGross * escrowPct) / 100,
      }

      const newCycles: Array<{
        id: string
        cycleNumber: number
        state: string
      }> = []

      const baseDate = partnership0.endDate
      for (let i = 0; i < extensionMonths; i++) {
        const cycleNumber = startCycleNumber + i
        const periodStart = addMonths(baseDate, i)
        const periodEnd = addMonths(baseDate, i + 1)
        const cycle = await t.monthlyCycle.create({
          data: {
            partnershipId,
            cycleNumber,
            periodStart,
            periodEnd,
            state: 'scheduled',
            grossAmount: dist.grossAmount,
            platformFee: dist.platformFee,
            upkeepAmount: dist.upkeepAmount,
            reserveAmount: dist.reserveAmount,
            escrowAmount: dist.escrowAmount,
            meetingRequired: true,
          },
        })
        await t.paymentSchedule.create({
          data: {
            partnershipId,
            scheduledFor: periodStart,
            amount: dist.grossAmount,
            currency: CURRENCY,
            status: 'scheduled',
          },
        })
        newCycles.push({ id: cycle.id, cycleNumber, state: cycle.state })
        await eventBus.append(t, {
          eventType: 'MonthlyCycleCreated',
          aggregateType: 'MonthlyCycle',
          aggregateId: cycle.id,
          actorId: actorId ?? null,
          payload: {
            partnershipId,
            cycleId: cycle.id,
            cycleNumber,
            periodEnd: periodEnd.toISOString(),
            grossAmount: dist.grossAmount,
          },
          partnershipId,
        })
      }

      // Transition back to active + extend endDate.
      const updated = await t.partnership.update({
        where: { id: partnershipId },
        data: { state: 'active', active: true, endDate: newEndDate },
      })

      await eventBus.append(t, {
        eventType: 'SubscriptionRenewed',
        aggregateType: 'Partnership',
        aggregateId: partnershipId,
        actorId: actorId ?? null,
        payload: {
          partnershipId,
          newEndDate: newEndDate.toISOString(),
        },
        partnershipId,
      })

      await auditLog({
        action: 'partnership.renew',
        entityType: 'Partnership',
        entityId: partnershipId,
        actorId: actorId ?? null,
        before: { endDate: partnership0.endDate.toISOString(), state: partnership0.state },
        after: { endDate: newEndDate.toISOString(), state: 'active', newCycles: extensionMonths },
        tx: t,
      })

      return { updated, newCycles }
    })

    // Process the first new cycle (outside the tx — wallet ops).
    if (result.newCycles[0]) {
      try {
        await this.processCycle(result.newCycles[0].id, actorId)
      } catch {
        // The renewal itself succeeded; the first cycle's processing failure
        // is non-fatal (the cycle is marked `failed` and the partnership may
        // be suspended by `processCycle`).
      }
    }

    return {
      partnershipId,
      newEndDate,
      newCycles: result.newCycles,
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // terminate
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Terminate a partnership: advance → `terminated`, release remaining escrow
   * (default policy: release to owner). Emits `PartnershipTerminated` and
   * `FundsReleased`.
   */
  async terminate(
    partnershipId: string,
    actorId: string,
    reason?: string,
  ): Promise<{ partnershipId: string; state: string; released: number }> {
    const partnership = await db.partnership.findUnique({
      where: { id: partnershipId },
    })
    if (!partnership) {
      throw new SubscriptionError('Partnership not found.', {
        code: 'PARTNERSHIP_NOT_FOUND',
        statusCode: 404,
        details: { partnershipId },
      })
    }
    if (partnership.state === 'terminated') {
      return { partnershipId, state: 'terminated', released: 0 }
    }

    // Release remaining escrow for all paid cycles (default policy: to owner).
    let totalReleased = 0
    const paidCycles = await db.monthlyCycle.findMany({
      where: { partnershipId, state: 'paid', escrowAmount: { gt: 0 } },
    })
    for (const cycle of paidCycles) {
      try {
        const res = await walletService.releaseFunds(
          partnership.ownerId,
          cycle.escrowAmount,
          CURRENCY,
          'escrow',
          `terminate:${cycle.id}`,
        )
        totalReleased += cycle.escrowAmount
        await db.$transaction(async (t) => {
          await eventBus.append(t, {
            eventType: 'FundsReleased',
            aggregateType: 'Wallet',
            aggregateId: res.walletId,
            actorId,
            payload: {
              walletId: res.walletId,
              amount: cycle.escrowAmount,
              currency: CURRENCY,
              purpose: 'escrow',
              refId: `terminate:${cycle.id}`,
            },
            partnershipId,
          })
        })
      } catch {
        // Best-effort — escrow may have been partially released already.
      }
    }

    // Atomic: terminate partnership + decrement profile.activePartners.
    await db.$transaction(async (t) => {
      await t.partnership.update({
        where: { id: partnershipId },
        data: { state: 'terminated', active: false },
      })
      await t.profile.update({
        where: { id: partnership.profileId },
        data: { activePartners: { decrement: 1 } },
      })
      await eventBus.append(t, {
        eventType: 'PartnershipTerminated',
        aggregateType: 'Partnership',
        aggregateId: partnershipId,
        actorId,
        payload: { partnershipId, reason },
        partnershipId,
      })
      await auditLog({
        action: 'partnership.terminate',
        entityType: 'Partnership',
        entityId: partnershipId,
        actorId,
        before: { state: partnership.state },
        after: { state: 'terminated', reason },
        reason: reason ?? null,
        tx: t,
      })
    })

    return { partnershipId, state: 'terminated', released: totalReleased }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // applyMonthlyPayout
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Release the rating-based portion of a cycle's upkeep from locked →
   * withdrawable on the owner's wallet. Uses the cycle's `ratingAverage`
   * (set by the MeetingVerified handler) + `AppConfig.ratingPayoutMap` to
   * compute the payout %. The rest stays locked.
   *
   * Emits `FundsReleased` (via `walletService.releaseFunds`).
   */
  async applyMonthlyPayout(cycleId: string): Promise<{
    cycleId: string
    ratingAverage: number
    payoutPercent: number
    released: number
    locked: number
  }> {
    const cycle = await db.monthlyCycle.findUnique({
      where: { id: cycleId },
      include: { partnership: true },
    })
    if (!cycle || !cycle.partnership) {
      throw new SubscriptionError('Cycle not found.', {
        code: 'CYCLE_NOT_FOUND',
        statusCode: 404,
        details: { cycleId },
      })
    }
    if (cycle.upkeepAmount <= 0) {
      return {
        cycleId,
        ratingAverage: cycle.ratingAverage ?? 0,
        payoutPercent: 0,
        released: 0,
        locked: 0,
      }
    }

    const config = await db.appConfig.findUnique({ where: { id: 'singleton' } })
    const map = parseRatingPayoutMap(config?.ratingPayoutMap)
    const rating = cycle.ratingAverage ?? 5 // default to 5⭐ if not yet rated
    const payoutPct = payoutPctForRating(map, rating)
    const releaseAmount = (cycle.upkeepAmount * payoutPct) / 100

    if (releaseAmount <= 0) {
      return {
        cycleId,
        ratingAverage: rating,
        payoutPercent: payoutPct,
        released: 0,
        locked: cycle.upkeepAmount,
      }
    }

    // Move `releaseAmount` from owner's locked → free. `releaseFunds` emits
    // `FundsReleased` internally.
    const releaseResult = await walletService.releaseFunds(
      cycle.partnership.ownerId,
      releaseAmount,
      CURRENCY,
      'upkeep',
      cycle.id,
    )

    const newReleased = cycle.payoutReleased + releaseAmount
    const newLocked = Math.max(0, cycle.upkeepAmount - newReleased)

    await db.$transaction(async (t) => {
      await t.monthlyCycle.update({
        where: { id: cycleId },
        data: {
          payoutReleased: newReleased,
          payoutLocked: newLocked,
          ratingAverage: rating,
        },
      })
      await auditLog({
        action: 'subscription.payout.applied',
        entityType: 'MonthlyCycle',
        entityId: cycleId,
        actorId: null,
        after: {
          ratingAverage: rating,
          payoutPercent: payoutPct,
          released: releaseAmount,
          totalReleased: newReleased,
          locked: newLocked,
        },
        tx: t,
      })
    })

    return {
      cycleId,
      ratingAverage: rating,
      payoutPercent: payoutPct,
      released: releaseAmount,
      locked: newLocked,
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // upgrade / downgrade
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Increase the partnership's slots. Takes effect on the next cycle (the
   * current cycle's gross is already fixed on its `MonthlyCycle` row).
   */
  async upgrade(
    partnershipId: string,
    newSlots: number,
    actorId: string,
  ): Promise<{ partnershipId: string; slots: number }> {
    if (!Number.isInteger(newSlots) || newSlots < 1) {
      throw new SubscriptionError('Slots must be a positive integer.', {
        code: 'INVALID_SLOTS',
        statusCode: 400,
        details: { newSlots },
      })
    }
    const partnership = await db.partnership.findUnique({
      where: { id: partnershipId },
    })
    if (!partnership) {
      throw new SubscriptionError('Partnership not found.', {
        code: 'PARTNERSHIP_NOT_FOUND',
        statusCode: 404,
        details: { partnershipId },
      })
    }
    if (newSlots <= partnership.slots) {
      throw new SubscriptionError(
        'Use downgrade to reduce slots; upgrade requires newSlots > current.',
        {
          code: 'INVALID_SLOT_DELTA',
          statusCode: 400,
          details: { current: partnership.slots, requested: newSlots },
        },
      )
    }
    const updated = await db.partnership.update({
      where: { id: partnershipId },
      data: { slots: newSlots },
    })
    await auditLog({
      action: 'partnership.upgrade',
      entityType: 'Partnership',
      entityId: partnershipId,
      actorId,
      before: { slots: partnership.slots },
      after: { slots: newSlots },
    })
    return { partnershipId, slots: updated.slots }
  }

  /**
   * Decrease the partnership's slots. Takes effect on the next cycle.
   */
  async downgrade(
    partnershipId: string,
    newSlots: number,
    actorId: string,
  ): Promise<{ partnershipId: string; slots: number }> {
    if (!Number.isInteger(newSlots) || newSlots < 1) {
      throw new SubscriptionError('Slots must be a positive integer.', {
        code: 'INVALID_SLOTS',
        statusCode: 400,
        details: { newSlots },
      })
    }
    const partnership = await db.partnership.findUnique({
      where: { id: partnershipId },
    })
    if (!partnership) {
      throw new SubscriptionError('Partnership not found.', {
        code: 'PARTNERSHIP_NOT_FOUND',
        statusCode: 404,
        details: { partnershipId },
      })
    }
    if (newSlots >= partnership.slots) {
      throw new SubscriptionError(
        'Use upgrade to increase slots; downgrade requires newSlots < current.',
        {
          code: 'INVALID_SLOT_DELTA',
          statusCode: 400,
          details: { current: partnership.slots, requested: newSlots },
        },
      )
    }
    const updated = await db.partnership.update({
      where: { id: partnershipId },
      data: { slots: newSlots },
    })
    await auditLog({
      action: 'partnership.downgrade',
      entityType: 'Partnership',
      entityId: partnershipId,
      actorId,
      before: { slots: partnership.slots },
      after: { slots: newSlots },
    })
    return { partnershipId, slots: updated.slots }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // getSchedule
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * List all cycles for a partnership with the revenue-distribution
   * breakdown.
   */
  async getSchedule(partnershipId: string): Promise<{
    partnershipId: string
    cycles: Array<{
      id: string
      cycleNumber: number
      periodStart: string
      periodEnd: string
      state: string
      grossAmount: number
      distribution: {
        platformFee: number
        upkeepAmount: number
        reserveAmount: number
        escrowAmount: number
      }
      payout: { released: number; locked: number }
      ratingAverage: number | null
      meetingVerified: boolean
      processedAt: string | null
      paymentIntentId: string | null
    }>
  }> {
    const cycles = await db.monthlyCycle.findMany({
      where: { partnershipId },
      orderBy: { cycleNumber: 'asc' },
    })
    return {
      partnershipId,
      cycles: cycles.map((c) => ({
        id: c.id,
        cycleNumber: c.cycleNumber,
        periodStart: c.periodStart.toISOString(),
        periodEnd: c.periodEnd.toISOString(),
        state: c.state,
        grossAmount: c.grossAmount,
        distribution: {
          platformFee: c.platformFee,
          upkeepAmount: c.upkeepAmount,
          reserveAmount: c.reserveAmount,
          escrowAmount: c.escrowAmount,
        },
        payout: { released: c.payoutReleased, locked: c.payoutLocked },
        ratingAverage: c.ratingAverage,
        meetingVerified: !!c.meetingVerifiedAt,
        processedAt: c.processedAt ? c.processedAt.toISOString() : null,
        paymentIntentId: c.paymentIntentId,
      })),
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // createFirstCycle — compat shim for the events/handlers.ts resolver.
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Compatibility method: the events-handlers module probes for
   * `subscriptionEngine.createFirstCycle(tx, partnership)` to create just the
   * first cycle (used by the LotteryCompleted handler). This delegates to
   * `createSchedule` and returns the first cycle.
   */
  async createFirstCycle(
    tx: PrismaTransaction,
    partnership: {
      id: string
      startDate: Date | string
      duration: string
      pricePerCycle: number
    },
  ): Promise<{
    cycleId: string
    cycleNumber: number
    periodEnd: Date
    grossAmount: number
  }> {
    const schedule = await this.createSchedule(partnership.id, tx)
    const first = schedule.cycles[0]
    if (!first) {
      // Fallback: no cycles were created (e.g. partnership already had cycles
      // but `createSchedule` returned the existing set — find the first).
      const existing = await tx.monthlyCycle.findFirst({
        where: { partnershipId: partnership.id },
        orderBy: { cycleNumber: 'asc' },
      })
      if (!existing) {
        throw new SubscriptionError('Failed to create first cycle.', {
          code: 'NO_CYCLE_CREATED',
          statusCode: 500,
          details: { partnershipId: partnership.id },
        })
      }
      return {
        cycleId: existing.id,
        cycleNumber: existing.cycleNumber,
        periodEnd: existing.periodEnd,
        grossAmount: existing.grossAmount,
      }
    }
    return {
      cycleId: first.id,
      cycleNumber: first.cycleNumber,
      periodEnd: first.periodEnd,
      grossAmount: first.grossAmount,
    }
  }

  /**
   * Compatibility method: `createNextCycle(tx, partnershipId)` for the
   * events-handlers module. Appends a single new cycle continuing the
   * sequence.
   */
  async createNextCycle(
    tx: PrismaTransaction,
    partnershipId: string,
  ): Promise<{
    cycleId: string
    cycleNumber: number
    periodEnd: Date
    grossAmount: number
  } | null> {
    const partnership = await tx.partnership.findUnique({
      where: { id: partnershipId },
      include: {
        profile: true,
        cycles: { orderBy: { cycleNumber: 'desc' }, take: 1 },
      },
    })
    if (!partnership) return null

    const lastCycle = partnership.cycles[0]
    const nextCycleNumber = (lastCycle?.cycleNumber ?? 0) + 1
    const baseDate = lastCycle?.periodEnd ?? partnership.startDate
    const periodStart = new Date(baseDate)
    const periodEnd = addMonths(baseDate, 1)

    const config = await tx.appConfig.findUnique({ where: { id: 'singleton' } })
    const platformFeePct = config?.platformFeePct ?? 10
    const upkeepPct = config?.upkeepPct ?? 60
    const reservePct = config?.reservePct ?? 15
    const escrowPct = config?.escrowPct ?? 15

    const slots = partnership.slots
    const monthlyGross =
      partnership.duration === 'yearly'
        ? ((partnership.profile?.yearlyPrice ?? 0) * slots) / 12
        : partnership.pricePerCycle * slots

    const cycle = await tx.monthlyCycle.create({
      data: {
        partnershipId,
        cycleNumber: nextCycleNumber,
        periodStart,
        periodEnd,
        state: 'scheduled',
        grossAmount: monthlyGross,
        platformFee: (monthlyGross * platformFeePct) / 100,
        upkeepAmount: (monthlyGross * upkeepPct) / 100,
        reserveAmount: (monthlyGross * reservePct) / 100,
        escrowAmount: (monthlyGross * escrowPct) / 100,
        meetingRequired: true,
      },
    })

    await eventBus.append(tx, {
      eventType: 'MonthlyCycleCreated',
      aggregateType: 'MonthlyCycle',
      aggregateId: cycle.id,
      actorId: null,
      payload: {
        partnershipId,
        cycleId: cycle.id,
        cycleNumber: nextCycleNumber,
        periodEnd: periodEnd.toISOString(),
        grossAmount: monthlyGross,
      },
      partnershipId,
    })

    return {
      cycleId: cycle.id,
      cycleNumber: nextCycleNumber,
      periodEnd,
      grossAmount: monthlyGross,
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // getMonthlyAverage — compat shim for events/handlers.ts rating-engine probe.
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Compatibility: the MeetingVerified handler probes for
   * `ratingEngine.getMonthlyAverage(rateeId, role, month)`. We expose it here
   * on the subscription engine as a thin pass-through that reads the Rating
   * table directly. (The canonical implementation lives in rating-engine.ts.)
   */
  async getMonthlyAverage(
    rateeId: string,
    role: string,
    month: string,
  ): Promise<number | null> {
    const ratings = await db.rating.findMany({
      where: { rateeId, role, month },
      select: { average: true },
    })
    if (ratings.length === 0) return null
    return ratings.reduce((s, r) => s + (r.average ?? 0), 0) / ratings.length
  }
}

/** Singleton — the ONLY subscription-engine entry point. */
export const subscriptionEngine = new SubscriptionEngine()

// Re-export the month helper for other engines / handlers.
export { currentMonthString, parseRatingPayoutMap, payoutPctForRating }
export type { RatingPayoutRow }
