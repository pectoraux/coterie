/**
 * verification-expiry-worker
 *
 * Calls `verificationService.expireVerifications()` which:
 *   - sets `VerificationBadge.status='expired'` where `expiresAt < now`
 *   - advances the linked `VerificationRequest` to `expired` if it is
 *     still in a pre-terminal state
 *   - writes an audit row per expired badge
 *
 * Also finds `VerificationRequest`s past their deadline (`expiresAt`)
 * and marks them `expired`.
 *
 * Job type: `verification.expire.check`.
 *
 * Cron schedule: every hour.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { verificationService } from '@/lib/domain-engine/verification-service'
import { auditLog } from '@/lib/audit'
import { registerWorker } from '../registry'

const DEFAULT_BATCH = 200

interface VerificationExpirePayload {
  badgeId?: string
}

async function expireVerifications(payload: VerificationExpirePayload): Promise<void> {
  if (payload.badgeId) {
    // Single-badge expiry — admin override path.
    const badge = await db.verificationBadge.findUnique({
      where: { id: payload.badgeId },
    })
    if (badge && badge.status === 'verified') {
      await db.verificationBadge.update({
        where: { id: badge.id },
        data: { status: 'expired' },
      })
      auditLog({
        action: 'verification.expire.badge',
        entityType: 'VerificationBadge',
        entityId: badge.id,
        actorId: null,
        outcome: 'success',
        after: { category: badge.category, userId: badge.userId },
      }).catch(() => {
        /* swallow */
      })
    }
    return
  }

  // Bulk expiry via the domain service.
  try {
    const expiredCount = await verificationService.expireVerifications()
    if (expiredCount > 0) {
      auditLog({
        action: 'verification.expire.batch',
        entityType: 'VerificationBadge',
        entityId: 'batch',
        actorId: null,
        outcome: 'success',
        after: { expiredCount },
      }).catch(() => {
        /* swallow */
      })
    }
  } catch (err: any) {
    auditLog({
      action: 'verification.expire.error',
      entityType: 'VerificationBadge',
      entityId: 'batch',
      actorId: null,
      outcome: 'failure',
      reason: err?.message ?? String(err),
    }).catch(() => {
      /* swallow */
    })
  }

  // Also expire overdue VerificationRequests (whose own `expiresAt`
  // has passed and whose state is pre-terminal).
  const now = new Date()
  const overdue = await db.verificationRequest.findMany({
    where: {
      state: { in: ['requested', 'scheduled', 'in_progress', 'submitted'] },
      expiresAt: { lt: now },
    },
    take: DEFAULT_BATCH,
  })
  for (const req of overdue) {
    try {
      await db.verificationRequest.update({
        where: { id: req.id },
        data: { state: 'expired' },
      })
      auditLog({
        action: 'verification.request.expired',
        entityType: 'VerificationRequest',
        entityId: req.id,
        actorId: null,
        outcome: 'success',
        after: { category: req.category, userId: req.userId },
      }).catch(() => {
        /* swallow */
      })
    } catch (err: any) {
      auditLog({
        action: 'verification.request.expire.error',
        entityType: 'VerificationRequest',
        entityId: req.id,
        actorId: null,
        outcome: 'failure',
        reason: err?.message ?? String(err),
      }).catch(() => {
        /* swallow */
      })
    }
  }
}

registerWorker('verification.expire.check', async (payload) => {
  await expireVerifications((payload as VerificationExpirePayload) ?? {})
})
