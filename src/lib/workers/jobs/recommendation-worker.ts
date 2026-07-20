/**
 * recommendation-worker
 *
 * Recomputes the `RecommendationSnapshot` for users whose snapshot is
 * stale (>5 min since `computedAt`) or missing. Calls
 * `recommendationEngine.recomputeSnapshot(userId)`.
 *
 * Job type: `recommendation.compute`.
 *
 * Cron schedule: every 5 minutes (registered by `WorkerRunner`).
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { recommendationEngine } from '@/lib/domain-engine/recommendation-engine'
import { auditLog } from '@/lib/audit'
import { registerWorker } from '../registry'

const STALE_MS = 5 * 60 * 1000 // 5 min
const DEFAULT_BATCH = 25

interface RecommendationComputePayload {
  userId?: string
}

async function recomputeStaleSnapshots(
  payload: RecommendationComputePayload,
): Promise<void> {
  if (payload.userId) {
    try {
      await recommendationEngine.recomputeSnapshot(payload.userId)
    } catch (err: any) {
      auditLog({
        action: 'recommendation.compute.error',
        entityType: 'User',
        entityId: payload.userId,
        actorId: null,
        outcome: 'failure',
        reason: err?.message ?? String(err),
      }).catch(() => {
        /* swallow */
      })
    }
    return
  }

  // Find users with a stale OR missing snapshot.
  const cutoff = new Date(Date.now() - STALE_MS)
  const staleSnapshots = await db.recommendationSnapshot.findMany({
    where: { computedAt: { lt: cutoff } },
    take: DEFAULT_BATCH,
    orderBy: { computedAt: 'asc' },
    select: { userId: true },
  })

  // Also pick a sample of users with NO snapshot (new users).
  // Left-join via findMany + filter — SQLite-friendly.
  const allUsers = await db.user.findMany({
    where: { status: 'active' },
    select: { id: true },
    take: 500,
  })
  const withSnapshot = new Set(staleSnapshots.map((s) => s.userId))
  const candidates = [
    ...staleSnapshots.map((s) => s.userId),
    ...allUsers.filter((u) => !withSnapshot.has(u.id)).map((u) => u.id),
  ].slice(0, DEFAULT_BATCH)

  for (const userId of candidates) {
    try {
      await recommendationEngine.recomputeSnapshot(userId)
    } catch (err: any) {
      auditLog({
        action: 'recommendation.compute.error',
        entityType: 'User',
        entityId: userId,
        actorId: null,
        outcome: 'failure',
        reason: err?.message ?? String(err),
      }).catch(() => {
        /* swallow */
      })
    }
  }
}

registerWorker('recommendation.compute', async (payload) => {
  await recomputeStaleSnapshots((payload as RecommendationComputePayload) ?? {})
})
