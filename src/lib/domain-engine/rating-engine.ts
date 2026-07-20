/**
 * Rating Engine — owns reputation scoring for the two rating roles in Coterie.
 *
 *  - `subscriberRatingEngine` — owners rate subscribers (holders) on
 *    politeness / honesty / reliability / commitments.
 *  - `ownerRatingEngine` — subscribers (holders) rate owners on
 *    authenticity / communication / appointments / matching.
 *
 * Each engine loads the configured `RatingConfig` weights, computes a
 * weighted average, writes a `Rating` row, and emits `RatingSubmitted`. The
 * ratee's reputation aggregate is recomputed from the full rating set (there
 * is no denormalized reputation field on `User` — `getReputation` is the
 * canonical read).
 *
 * `computeMonthlyPayoutPercent` maps a rating average to a payout percentage
 * using `AppConfig.ratingPayoutMap` (with linear interpolation for fractional
 * ratings) — consumed by `subscriptionEngine.applyMonthlyPayout`.
 *
 * `affectAcceptanceProbability` returns a 0..1 multiplier that lowers the
 * acceptance probability of low-reputation applicants in recommendations.
 *
 * All mutations are wrapped in `db.$transaction`, emit outbox events, and
 * write audit logs. `submit` is idempotent on `idempotencyKey`.
 */

import { db } from '@/lib/db'
import type { PrismaTransaction } from '@/lib/events/bus'
import { eventBus } from '@/lib/events/bus'
import { auditLog } from '@/lib/audit'
import { newIdempotencyKey } from '@/lib/crypto'
import {
  parseRatingPayoutMap,
  payoutPctForRating,
  currentMonthString,
  type RatingPayoutRow,
} from './subscription-engine'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type RatingRole = 'subscriber' | 'owner'

export interface SubscriberScores {
  politeness: number // 1..5
  honesty: number
  reliability: number
  commitments: number
}

export interface OwnerScores {
  authenticity: number // 1..5
  communication: number
  appointments: number
  matching: number
}

export interface RatingSubmitInputBase {
  partnershipId: string
  raterId: string
  comment?: string
  idempotencyKey?: string
}

export interface SubscriberRatingSubmitInput extends RatingSubmitInputBase {
  scores: SubscriberScores
}

export interface OwnerRatingSubmitInput extends RatingSubmitInputBase {
  scores: OwnerScores
}

export interface RatingSubmitResult {
  ratingId: string
  rateeId: string
  role: RatingRole
  average: number
  month: string
}

export interface ReputationResult {
  userId: string
  role: RatingRole
  average: number
  count: number
  dimensions: Record<string, number>
  trend: {
    recent: number // average of the last 3 ratings
    previous: number // average of the 3 ratings before that (0 if none)
    direction: 'up' | 'down' | 'flat'
  }
}

export interface RatingConfigWeights {
  // subscriber
  wPoliteness: number
  wHonesty: number
  wReliability: number
  wCommitments: number
  // owner
  wAuthenticity: number
  wCommunication: number
  wAppointments: number
  wMatching: number
  // recommendation blend weight for ratings
  recWeightRating: number
}

export type SetWeightsInput = Partial<RatingConfigWeights>

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}

function avg(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((s, v) => s + v, 0) / values.length
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

async function loadConfig(
  tx?: PrismaTransaction,
): Promise<RatingConfigWeights> {
  const config = tx
    ? await tx.ratingConfig.findUnique({ where: { id: 'singleton' } })
    : await db.ratingConfig.findUnique({ where: { id: 'singleton' } })
  return {
    wPoliteness: config?.wPoliteness ?? 0.3,
    wHonesty: config?.wHonesty ?? 0.3,
    wReliability: config?.wReliability ?? 0.2,
    wCommitments: config?.wCommitments ?? 0.2,
    wAuthenticity: config?.wAuthenticity ?? 0.3,
    wCommunication: config?.wCommunication ?? 0.25,
    wAppointments: config?.wAppointments ?? 0.25,
    wMatching: config?.wMatching ?? 0.2,
    recWeightRating: config?.recWeightRating ?? 0.18,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Base rating engine (shared by subscriber + owner engines)
// ─────────────────────────────────────────────────────────────────────────────

interface RatingEngineOptions {
  role: RatingRole
}

abstract class BaseRatingEngine {
  protected abstract readonly role: RatingRole

  /**
   * Load the partnership and derive the ratee:
   *  - subscriber engine: rater = owner, ratee = holder (subscriber).
   *  - owner engine: rater = holder, ratee = owner.
   */
  protected async resolveRatee(
    tx: PrismaTransaction,
    partnershipId: string,
    raterId: string,
  ): Promise<{ rateeId: string; profileId: string | null; ownerId: string; holderId: string }> {
    const partnership = await tx.partnership.findUnique({
      where: { id: partnershipId },
      select: { id: true, ownerId: true, holderId: true, profileId: true },
    })
    if (!partnership) {
      throw new RatingEngineError('Partnership not found.', {
        code: 'PARTNERSHIP_NOT_FOUND',
        statusCode: 404,
        details: { partnershipId },
      })
    }
    if (this.role === 'subscriber') {
      // The owner rates the subscriber (holder).
      if (raterId !== partnership.ownerId) {
        throw new RatingEngineError(
          'Only the profile owner may submit a subscriber rating.',
          {
            code: 'FORBIDDEN_RATER',
            statusCode: 403,
            details: { raterId, expected: partnership.ownerId },
          },
        )
      }
      return {
        rateeId: partnership.holderId,
        profileId: partnership.profileId,
        ownerId: partnership.ownerId,
        holderId: partnership.holderId,
      }
    } else {
      // The holder rates the owner.
      if (raterId !== partnership.holderId) {
        throw new RatingEngineError(
          'Only the subscriber (holder) may submit an owner rating.',
          {
            code: 'FORBIDDEN_RATER',
            statusCode: 403,
            details: { raterId, expected: partnership.holderId },
          },
        )
      }
      return {
        rateeId: partnership.ownerId,
        profileId: partnership.profileId,
        ownerId: partnership.ownerId,
        holderId: partnership.holderId,
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Typed error
// ─────────────────────────────────────────────────────────────────────────────

export interface RatingEngineErrorOptions {
  code?: string
  statusCode?: number
  details?: Record<string, unknown>
}

export class RatingEngineError extends Error {
  readonly code: string
  readonly statusCode: number
  readonly details?: Record<string, unknown>

  constructor(message: string, opts?: RatingEngineErrorOptions) {
    super(message)
    this.name = 'RatingEngineError'
    this.code = opts?.code ?? 'RATING_ERROR'
    this.statusCode = opts?.statusCode ?? 500
    this.details = opts?.details
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Subscriber rating engine
// ─────────────────────────────────────────────────────────────────────────────

class SubscriberRatingEngine extends BaseRatingEngine {
  protected readonly role: RatingRole = 'subscriber'

  /**
   * Submit a subscriber rating. Loads the RatingConfig subscriber weights,
   * computes the weighted average of the four subscriber dimensions, writes a
   * `Rating` row (role='subscriber'), and emits `RatingSubmitted`. Idempotent
   * on `idempotencyKey`.
   */
  async submit(
    input: SubscriberRatingSubmitInput,
  ): Promise<RatingSubmitResult> {
    const { partnershipId, raterId, scores, comment, idempotencyKey } = input
    const key = idempotencyKey ?? newIdempotencyKey('rating_sub')

    // Validate scores 1..5
    for (const [dim, v] of Object.entries(scores)) {
      if (!Number.isFinite(v) || v < 1 || v > 5) {
        throw new RatingEngineError(
          `Score for '${dim}' must be a number between 1 and 5.`,
          {
            code: 'INVALID_SCORE',
            statusCode: 400,
            details: { dimension: dim, value: v },
          },
        )
      }
    }

    return db.$transaction(async (t) => {
      // Idempotency: if a rating with this key exists, return it.
      const existing = await t.rating.findUnique({
        where: { idempotencyKey: key },
      })
      if (existing) {
        return {
          ratingId: existing.id,
          rateeId: existing.rateeId,
          role: existing.role as RatingRole,
          average: existing.average,
          month: existing.month,
        }
      }

      const { rateeId, profileId } = await this.resolveRatee(
        t,
        partnershipId,
        raterId,
      )
      const config = await loadConfig(t)
      const average =
        scores.politeness * config.wPoliteness +
        scores.honesty * config.wHonesty +
        scores.reliability * config.wReliability +
        scores.commitments * config.wCommitments
      const avgClamped = round2(clamp(average, 0, 5))
      const month = currentMonthString()

      const rating = await t.rating.create({
        data: {
          profileId,
          raterId,
          rateeId,
          role: 'subscriber',
          month,
          politeness: scores.politeness,
          honesty: scores.honesty,
          reliability: scores.reliability,
          commitments: scores.commitments,
          average: avgClamped,
          weights: JSON.stringify({
            wPoliteness: config.wPoliteness,
            wHonesty: config.wHonesty,
            wReliability: config.wReliability,
            wCommitments: config.wCommitments,
          }),
          comment: comment ?? null,
          idempotencyKey: key,
        },
      })

      await eventBus.append(t, {
        eventType: 'RatingSubmitted',
        aggregateType: 'Rating',
        aggregateId: rating.id,
        actorId: raterId,
        payload: {
          ratingId: rating.id,
          rateeId,
          role: 'subscriber',
          average: avgClamped,
          month,
        },
        partnershipId,
      })

      await auditLog({
        action: 'rating.subscriber.submit',
        entityType: 'Rating',
        entityId: rating.id,
        actorId: raterId,
        after: {
          partnershipId,
          rateeId,
          scores,
          average: avgClamped,
          month,
        },
        tx: t,
      })

      return {
        ratingId: rating.id,
        rateeId,
        role: 'subscriber',
        average: avgClamped,
        month,
      }
    })
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Owner rating engine
// ─────────────────────────────────────────────────────────────────────────────

class OwnerRatingEngine extends BaseRatingEngine {
  protected readonly role: RatingRole = 'owner'

  /**
   * Submit an owner rating. Loads the RatingConfig owner weights, computes
   * the weighted average of the four owner dimensions, writes a `Rating` row
   * (role='owner'), and emits `RatingSubmitted`. Idempotent on
   * `idempotencyKey`.
   */
  async submit(input: OwnerRatingSubmitInput): Promise<RatingSubmitResult> {
    const { partnershipId, raterId, scores, comment, idempotencyKey } = input
    const key = idempotencyKey ?? newIdempotencyKey('rating_own')

    for (const [dim, v] of Object.entries(scores)) {
      if (!Number.isFinite(v) || v < 1 || v > 5) {
        throw new RatingEngineError(
          `Score for '${dim}' must be a number between 1 and 5.`,
          {
            code: 'INVALID_SCORE',
            statusCode: 400,
            details: { dimension: dim, value: v },
          },
        )
      }
    }

    return db.$transaction(async (t) => {
      const existing = await t.rating.findUnique({
        where: { idempotencyKey: key },
      })
      if (existing) {
        return {
          ratingId: existing.id,
          rateeId: existing.rateeId,
          role: existing.role as RatingRole,
          average: existing.average,
          month: existing.month,
        }
      }

      const { rateeId, profileId } = await this.resolveRatee(
        t,
        partnershipId,
        raterId,
      )
      const config = await loadConfig(t)
      const average =
        scores.authenticity * config.wAuthenticity +
        scores.communication * config.wCommunication +
        scores.appointments * config.wAppointments +
        scores.matching * config.wMatching
      const avgClamped = round2(clamp(average, 0, 5))
      const month = currentMonthString()

      const rating = await t.rating.create({
        data: {
          profileId,
          raterId,
          rateeId,
          role: 'owner',
          month,
          authenticity: scores.authenticity,
          communication: scores.communication,
          appointments: scores.appointments,
          matching: scores.matching,
          average: avgClamped,
          weights: JSON.stringify({
            wAuthenticity: config.wAuthenticity,
            wCommunication: config.wCommunication,
            wAppointments: config.wAppointments,
            wMatching: config.wMatching,
          }),
          comment: comment ?? null,
          idempotencyKey: key,
        },
      })

      await eventBus.append(t, {
        eventType: 'RatingSubmitted',
        aggregateType: 'Rating',
        aggregateId: rating.id,
        actorId: raterId,
        payload: {
          ratingId: rating.id,
          rateeId,
          role: 'owner',
          average: avgClamped,
          month,
        },
        partnershipId,
      })

      await auditLog({
        action: 'rating.owner.submit',
        entityType: 'Rating',
        entityId: rating.id,
        actorId: raterId,
        after: {
          partnershipId,
          rateeId,
          scores,
          average: avgClamped,
          month,
        },
        tx: t,
      })

      return {
        ratingId: rating.id,
        rateeId,
        role: 'owner',
        average: avgClamped,
        month,
      }
    })
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared reputation / payout / acceptance functions
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compute the reputation aggregate for a user in a given role: overall
 * average, count, per-dimension averages, and a 3-vs-previous-3 trend.
 */
async function getReputation(
  userId: string,
  role: RatingRole,
): Promise<ReputationResult> {
  const ratings = await db.rating.findMany({
    where: { rateeId: userId, role },
    orderBy: { createdAt: 'desc' },
    select: {
      average: true,
      politeness: true,
      honesty: true,
      reliability: true,
      commitments: true,
      authenticity: true,
      communication: true,
      appointments: true,
      matching: true,
      createdAt: true,
    },
  })

  const count = ratings.length
  const average = round2(avg(ratings.map((r) => r.average ?? 0)))

  const dims: Record<string, number> = {}
  if (role === 'subscriber') {
    dims.politeness = round2(
      avg(ratings.map((r) => r.politeness ?? 0).filter((v) => v > 0)),
    )
    dims.honesty = round2(
      avg(ratings.map((r) => r.honesty ?? 0).filter((v) => v > 0)),
    )
    dims.reliability = round2(
      avg(ratings.map((r) => r.reliability ?? 0).filter((v) => v > 0)),
    )
    dims.commitments = round2(
      avg(ratings.map((r) => r.commitments ?? 0).filter((v) => v > 0)),
    )
  } else {
    dims.authenticity = round2(
      avg(ratings.map((r) => r.authenticity ?? 0).filter((v) => v > 0)),
    )
    dims.communication = round2(
      avg(ratings.map((r) => r.communication ?? 0).filter((v) => v > 0)),
    )
    dims.appointments = round2(
      avg(ratings.map((r) => r.appointments ?? 0).filter((v) => v > 0)),
    )
    dims.matching = round2(
      avg(ratings.map((r) => r.matching ?? 0).filter((v) => v > 0)),
    )
  }

  const recent = ratings.slice(0, 3)
  const previous = ratings.slice(3, 6)
  const recentAvg = round2(avg(recent.map((r) => r.average ?? 0)))
  const previousAvg = round2(avg(previous.map((r) => r.average ?? 0)))
  let direction: 'up' | 'down' | 'flat' = 'flat'
  if (recentAvg > previousAvg + 0.1) direction = 'up'
  else if (recentAvg < previousAvg - 0.1) direction = 'down'

  return {
    userId,
    role,
    average,
    count,
    dimensions: dims,
    trend: { recent: recentAvg, previous: previousAvg, direction },
  }
}

/**
 * Map a (possibly fractional) rating average to a payout percentage using
 * `AppConfig.ratingPayoutMap` with linear interpolation.
 *
 * Default tiers: 1⭐→40%, 2⭐→50%, 3⭐→60%, 4⭐→70%, 5⭐→80%.
 * For 4.5 → interpolates between 70% and 80% → 75%.
 */
async function computeMonthlyPayoutPercent(
  ratingAverage: number,
): Promise<number> {
  const config = await db.appConfig.findUnique({ where: { id: 'singleton' } })
  const map = parseRatingPayoutMap(config?.ratingPayoutMap)
  return round2(payoutPctForRating(map, ratingAverage))
}

/**
 * Return a 0..1 multiplier representing how much an applicant's reputation
 * affects their acceptance probability in recommendations.
 *
 * No ratings → 1.0 (neutral). 5⭐ → 1.0. 1⭐ → 0.4. Linear in between.
 */
async function affectAcceptanceProbability(
  applicantId: string,
): Promise<number> {
  const rep = await getReputation(applicantId, 'subscriber')
  if (rep.count === 0) return 1.0
  // Map 1..5 → 0.4..1.0
  const m = 0.4 + ((rep.average - 1) / 4) * 0.6
  return clamp(round2(m), 0.4, 1.0)
}

/**
 * Admin: update the RatingConfig weights. Emits `ConfigUpdated`.
 */
async function setWeights(
  input: SetWeightsInput,
  actorId?: string,
): Promise<RatingConfigWeights> {
  const data: Partial<RatingConfigWeights> = {}
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined && typeof v === 'number' && Number.isFinite(v)) {
      ;(data as Record<string, number>)[k] = v
    }
  }
  const before = await db.ratingConfig.findUnique({ where: { id: 'singleton' } })
  const updated = await db.ratingConfig.upsert({
    where: { id: 'singleton' },
    create: {
      id: 'singleton',
      wPoliteness: data.wPoliteness ?? 0.3,
      wHonesty: data.wHonesty ?? 0.3,
      wReliability: data.wReliability ?? 0.2,
      wCommitments: data.wCommitments ?? 0.2,
      wAuthenticity: data.wAuthenticity ?? 0.3,
      wCommunication: data.wCommunication ?? 0.25,
      wAppointments: data.wAppointments ?? 0.25,
      wMatching: data.wMatching ?? 0.2,
      recWeightRating: data.recWeightRating ?? 0.18,
    },
    update: data,
  })

  await db.$transaction(async (t) => {
    await eventBus.append(t, {
      eventType: 'ConfigUpdated',
      aggregateType: 'Config',
      aggregateId: 'singleton',
      actorId: actorId ?? null,
      payload: {
        key: 'ratingConfig',
        before: before
          ? {
              wPoliteness: before.wPoliteness,
              wHonesty: before.wHonesty,
              wReliability: before.wReliability,
              wCommitments: before.wCommitments,
              wAuthenticity: before.wAuthenticity,
              wCommunication: before.wCommunication,
              wAppointments: before.wAppointments,
              wMatching: before.wMatching,
              recWeightRating: before.recWeightRating,
            }
          : null,
        after: data,
        actorId: actorId ?? null,
      },
    })
    await auditLog({
      action: 'rating.config.setWeights',
      entityType: 'RatingConfig',
      entityId: 'singleton',
      actorId: actorId ?? null,
      before,
      after: data,
      tx: t,
    })
  })

  return {
    wPoliteness: updated.wPoliteness,
    wHonesty: updated.wHonesty,
    wReliability: updated.wReliability,
    wCommitments: updated.wCommitments,
    wAuthenticity: updated.wAuthenticity,
    wCommunication: updated.wCommunication,
    wAppointments: updated.wAppointments,
    wMatching: updated.wMatching,
    recWeightRating: updated.recWeightRating,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Compat shim: the MeetingVerified handler probes for
// `ratingEngine.getMonthlyAverage(rateeId, role, month)`. We expose it on a
// lightweight `ratingEngine` object so the dynamic-import resolver in
// events/handlers.ts picks it up.
// ─────────────────────────────────────────────────────────────────────────────

async function getMonthlyAverage(
  rateeId: string,
  role: string,
  month: string,
): Promise<number | null> {
  const ratings = await db.rating.findMany({
    where: { rateeId, role, month },
    select: { average: true },
  })
  if (ratings.length === 0) return null
  return avg(ratings.map((r) => r.average ?? 0))
}

// ─────────────────────────────────────────────────────────────────────────────
// Singletons
// ─────────────────────────────────────────────────────────────────────────────

export const subscriberRatingEngine = new SubscriberRatingEngine()
export const ownerRatingEngine = new OwnerRatingEngine()

/**
 * Aggregate facade exposing the shared reputation / payout / acceptance /
 * admin functions + the compat `getMonthlyAverage` shim. This is what the
 * events-handlers module resolves when it probes for `ratingEngine`.
 */
export const ratingEngine = {
  getReputation,
  computeMonthlyPayoutPercent,
  affectAcceptanceProbability,
  setWeights,
  getMonthlyAverage,
}

export type { RatingPayoutRow }
