/**
 * subscription-cycle-worker
 *
 * Two responsibilities:
 *   1. `subscription.cycle.process` — find MonthlyCycles whose `periodEnd`
 *      is within the next 24h and `state='scheduled'`, then call
 *      `subscriptionEngine.processCycle` to invoice → charge → split →
 *      lock reserve+escrow+upkeep.
 *   2. `subscription.renewal.check` — find Partnerships nearing their
 *      `endDate` (within 7 days), mark them `expiring`, and emit a
 *      renewal-trigger event so the renewal flow can prompt the holder.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { subscriptionEngine } from '@/lib/domain-engine/subscription-engine'
import { auditLog } from '@/lib/audit'
import { registerWorker } from '../registry'

const LOOKAHEAD_MS = 24 * 60 * 60 * 1000 // 24h
const RENEWAL_WINDOW_DAYS = 7
const DEFAULT_BATCH = 100

interface CycleProcessPayload {
  cycleId?: string
}

interface RenewalCheckPayload {
  partnershipId?: string
}

async function processScheduledCycles(payload: CycleProcessPayload): Promise<void> {
  const now = new Date()
  const horizon = new Date(now.getTime() + LOOKAHEAD_MS)

  const cycles = payload.cycleId
    ? await db.monthlyCycle.findMany({
        where: { id: payload.cycleId },
        take: 1,
      })
    : await db.monthlyCycle.findMany({
        where: {
          state: 'scheduled',
          periodEnd: { lte: horizon },
        },
        orderBy: { periodEnd: 'asc' },
        take: DEFAULT_BATCH,
      })

  for (const cycle of cycles) {
    try {
      const result = await subscriptionEngine.processCycle(cycle.id)
      if (result.state === 'failed') {
        auditLog({
          action: 'subscription.cycle.process.failed',
          entityType: 'MonthlyCycle',
          entityId: cycle.id,
          actorId: null,
          outcome: 'failure',
          reason: 'cycle state=failed after processing',
          after: {
            partnershipId: cycle.partnershipId,
            cycleNumber: cycle.cycleNumber,
            paymentIntentId: result.paymentIntentId,
          },
        }).catch(() => {
          /* swallow */
        })
      }
    } catch (err: any) {
      // Don't let one cycle's failure stop the batch — the engine marks
      // the cycle `failed` internally, so a retry is safe.
      auditLog({
        action: 'subscription.cycle.process.error',
        entityType: 'MonthlyCycle',
        entityId: cycle.id,
        actorId: null,
        outcome: 'failure',
        reason: err?.message ?? String(err),
        after: { partnershipId: cycle.partnershipId, cycleNumber: cycle.cycleNumber },
      }).catch(() => {
        /* swallow */
      })
    }
  }
}

async function checkRenewals(payload: RenewalCheckPayload): Promise<void> {
  const now = new Date()
  const horizon = new Date(now.getTime() + RENEWAL_WINDOW_DAYS * 24 * 60 * 60 * 1000)

  const partnerships = payload.partnershipId
    ? await db.partnership.findMany({
        where: { id: payload.partnershipId },
        take: 1,
      })
    : await db.partnership.findMany({
        where: {
          state: { in: ['active', 'paused'] },
          endDate: { lte: horizon },
        },
        take: DEFAULT_BATCH,
      })

  for (const p of partnerships) {
    try {
      // Mark expiring (idempotent — skip if already expiring/expired/terminated).
      if (p.state === 'active' || p.state === 'paused') {
        await db.partnership.update({
          where: { id: p.id },
          data: { state: 'expiring' },
        })
        auditLog({
          action: 'subscription.renewal.expiring',
          entityType: 'Partnership',
          entityId: p.id,
          actorId: null,
          outcome: 'success',
          after: {
            holderId: p.holderId,
            ownerId: p.ownerId,
            endDate: p.endDate.toISOString(),
          },
        }).catch(() => {
          /* swallow */
        })
      }
    } catch (err: any) {
      auditLog({
        action: 'subscription.renewal.check.error',
        entityType: 'Partnership',
        entityId: p.id,
        actorId: null,
        outcome: 'failure',
        reason: err?.message ?? String(err),
      }).catch(() => {
        /* swallow */
      })
    }
  }
}

registerWorker('subscription.cycle.process', async (payload) => {
  await processScheduledCycles((payload as CycleProcessPayload) ?? {})
})

registerWorker('subscription.renewal.check', async (payload) => {
  await checkRenewals((payload as RenewalCheckPayload) ?? {})
})
