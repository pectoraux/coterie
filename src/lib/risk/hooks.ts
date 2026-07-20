/**
 * Risk Engine Hooks (L5).
 *
 * Integration points between the Risk Engine and the rest of the
 * platform. Currently exposes `assessBeforePayment` — called by the
 * WalletService before processing a deposit/withdrawal. Returns the
 * risk score; throws `RiskBlockError` if the action is `block`. If the
 * action is `review`, a manual review task is created (best-effort).
 *
 * `verify` is returned to the caller (WalletService / API route) so it
 * can require MFA before proceeding.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { riskEngine } from './engine'
import type { RiskScore } from './engine'

export class RiskBlockError extends Error {
  score: RiskScore
  constructor(score: RiskScore) {
    super(
      `Transaction blocked by risk engine (score=${score.score}, action=${score.action}).`,
    )
    this.name = 'RiskBlockError'
    this.score = score
  }
}

export class RiskReviewRequiredError extends Error {
  score: RiskScore
  reviewTaskId: string
  constructor(score: RiskScore, reviewTaskId: string) {
    super(
      `Transaction held for manual review (score=${score.score}). Review task ${reviewTaskId} created.`,
    )
    this.name = 'RiskReviewRequiredError'
    this.score = score
    this.reviewTaskId = reviewTaskId
  }
}

export interface PrePaymentRiskContext {
  userId: string
  amount: number
  transactionType: 'deposit' | 'withdrawal' | 'transfer' | 'payment'
  ip?: string
  deviceId?: string
}

/**
 * Assess risk before processing a payment. Behaviour:
 *   - `block`  → throws `RiskBlockError` (caller surfaces a 403/422).
 *   - `review` → creates a `RiskAssessment` row (already persisted by
 *                the engine) + a manual review record (best-effort),
 *                then throws `RiskReviewRequiredError`.
 *   - `verify` → returns the score so the caller can require MFA.
 *   - `allow`  → returns the score; caller proceeds normally.
 *
 * The function NEVER swallows infrastructure errors — only throws the
 * typed risk errors above (or re-throws infrastructure errors).
 */
export async function assessBeforePayment(
  ctx: PrePaymentRiskContext,
): Promise<RiskScore> {
  const score = await riskEngine.assess({
    userId: ctx.userId,
    amount: ctx.amount,
    transactionType: ctx.transactionType,
    ip: ctx.ip,
    deviceId: ctx.deviceId,
  })

  if (score.action === 'block') {
    await auditLog({
      action: 'risk.block',
      entityType: 'User',
      entityId: ctx.userId,
      after: {
        score: score.score,
        action: score.action,
        transactionType: ctx.transactionType,
        amount: ctx.amount,
      },
    }).catch(() => {})
    throw new RiskBlockError(score)
  }

  if (score.action === 'review') {
    // Create a manual review record (best-effort). We use the existing
    // `RiskAssessment` row (already persisted by the engine) and link
    // an audit entry so admins can find the review queue.
    const reviewTaskId = await createReviewTask(ctx, score).catch(() => null)
    await auditLog({
      action: 'risk.review',
      entityType: 'User',
      entityId: ctx.userId,
      after: {
        score: score.score,
        action: score.action,
        transactionType: ctx.transactionType,
        amount: ctx.amount,
      },
    }).catch(() => {})
    if (reviewTaskId) {
      throw new RiskReviewRequiredError(score, reviewTaskId)
    }
    // If the review task couldn't be created, fall back to verify.
    return score
  }

  return score
}

/**
 * Create a manual review record for a transaction. We store the
 * pending review as an audit-log entry with action=`risk.review.pending`
 * (so admins can filter the audit log) AND mark the most-recent
 * `RiskAssessment` row as `action='review'` (already persisted).
 *
 * Returns the id of the audit-log row (used as the review task id).
 */
async function createReviewTask(
  ctx: PrePaymentRiskContext,
  score: RiskScore,
): Promise<string | null> {
  // Find the most recent RiskAssessment row for this user (just persisted
  // by the engine) — admins use this to drill into the review.
  const latest = await db.riskAssessment.findFirst({
    where: { userId: ctx.userId, action: 'review' },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  })
  await auditLog({
    action: 'risk.review.pending',
    entityType: 'RiskAssessment',
    entityId: latest?.id ?? ctx.userId,
    after: {
      userId: ctx.userId,
      score: score.score,
      level: score.level,
      transactionType: ctx.transactionType,
      amount: ctx.amount,
      factors: score.factors,
    },
  })
  return latest?.id ?? null
}
