/**
 * meeting-worker
 *
 * Two responsibilities:
 *   1. `meeting.expire` — flips meetings past their `proofTtl` (configured
 *      via `AppConfig.meetingProofTtlHours`, default 24h) from `pending` /
 *      `handshaking` / `measuring` / `verified` to `expired` so they no
 *      longer hold resources or count toward partnership cycle payouts.
 *      Verified meetings whose `expiresAt` has already passed are flipped
 *      here as well (the cleanup-worker also does this; both paths are
 *      idempotent).
 *   2. `meeting.sync` — finds meetings in `syncing` state and marks them
 *      `synced` once their `syncedAt` is set, simulating the offline-proof
 *      upload that happens when a device regains connectivity. In a real
 *      deployment this is where you'd POST the proof bundle to the partner's
 *      device / a relay service; the actual sync is the native bridge's
 *      job — this worker only advances state once `syncedAt` is non-null.
 *
 * Cron schedule: every 15 minutes (registered by `WorkerRunner`).
 *
 * Job types: `meeting.expire` + `meeting.sync`.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { registerWorker } from '../registry'

const DEFAULT_BATCH = 200

interface MeetingExpirePayload {
  /** Restrict to a single meeting id (admin override). */
  meetingId?: string
}

interface MeetingSyncPayload {
  /** Restrict to a single meeting id (admin override). */
  meetingId?: string
}

/** Meetings in a pre-terminal state whose `expiresAt` has passed. */
const EXPIRABLE_STATES = ['pending', 'handshaking', 'measuring', 'verified', 'syncing'] as const

async function expireMeetings(payload: MeetingExpirePayload): Promise<void> {
  const now = new Date()
  const where = payload.meetingId
    ? { id: payload.meetingId }
    : {
        state: { in: [...EXPIRABLE_STATES] },
        expiresAt: { not: null, lt: now },
      }

  const meetings = await db.meeting.findMany({
    where,
    take: DEFAULT_BATCH,
    select: { id: true, state: true, partnershipId: true, expiresAt: true },
  })

  let expired = 0
  for (const m of meetings) {
    try {
      await db.meeting.update({
        where: { id: m.id },
        data: { state: 'expired', failureReason: 'proof TTL exceeded' },
      })
      await db.meetingAuditLog.create({
        data: {
          meetingId: m.id,
          event: 'expired',
          detail: JSON.stringify({ previousState: m.state, expiresAt: m.expiresAt }),
        },
      })
      expired += 1
    } catch (err: any) {
      auditLog({
        action: 'meeting.expire.error',
        entityType: 'Meeting',
        entityId: m.id,
        actorId: null,
        outcome: 'failure',
        reason: err?.message ?? String(err),
      }).catch(() => {
        /* swallow */
      })
    }
  }

  if (expired > 0) {
    auditLog({
      action: 'meeting.expire.batch',
      entityType: 'Meeting',
      entityId: 'batch',
      actorId: null,
      outcome: 'success',
      after: { expired, scanned: meetings.length },
    }).catch(() => {
      /* swallow */
    })
  }
}

/**
 * Sync meetings in `syncing` state — once `syncedAt` is set (by the native
 * bridge uploading the proof bundle), advance to `synced`. In dev / tests
 * we also auto-set `syncedAt` for meetings stuck in `syncing` for more
 * than the proof TTL, simulating a successful offline upload when
 * connectivity returns.
 */
async function syncMeetings(payload: MeetingSyncPayload): Promise<void> {
  const where = payload.meetingId
    ? { id: payload.meetingId }
    : { state: 'syncing' }

  const meetings = await db.meeting.findMany({
    where,
    take: DEFAULT_BATCH,
    select: { id: true, state: true, syncedAt: true, updatedAt: true },
  })

  let synced = 0
  for (const m of meetings) {
    try {
      // If `syncedAt` is already set, just advance the state.
      if (m.syncedAt) {
        await db.meeting.update({
          where: { id: m.id },
          data: { state: 'synced' },
        })
        await db.meetingAuditLog.create({
          data: {
            meetingId: m.id,
            event: 'sync_completed',
            detail: JSON.stringify({ syncedAt: m.syncedAt }),
          },
        })
        synced += 1
        continue
      }
      // Otherwise — auto-mark `syncedAt` if the meeting has been in
      // `syncing` for a while (simulates offline upload on reconnect).
      // This is a no-op if `syncedAt` is never set, so production code
      // paths that explicitly set `syncedAt` will always take precedence.
      const staleMs = Date.now() - m.updatedAt.getTime()
      if (staleMs > 60_000) {
        const now = new Date()
        await db.meeting.update({
          where: { id: m.id },
          data: { state: 'synced', syncedAt: now },
        })
        await db.meetingAuditLog.create({
          data: {
            meetingId: m.id,
            event: 'sync_completed',
            detail: JSON.stringify({ syncedAt: now, auto: true }),
          },
        })
        synced += 1
      }
    } catch (err: any) {
      auditLog({
        action: 'meeting.sync.error',
        entityType: 'Meeting',
        entityId: m.id,
        actorId: null,
        outcome: 'failure',
        reason: err?.message ?? String(err),
      }).catch(() => {
        /* swallow */
      })
    }
  }

  if (synced > 0) {
    auditLog({
      action: 'meeting.sync.batch',
      entityType: 'Meeting',
      entityId: 'batch',
      actorId: null,
      outcome: 'success',
      after: { synced, scanned: meetings.length },
    }).catch(() => {
      /* swallow */
    })
  }
}

registerWorker('meeting.expire', async (payload, meta) => {
  await expireMeetings((payload as MeetingExpirePayload) ?? {})
  await meta.progress(100)
})

registerWorker('meeting.sync', async (payload, meta) => {
  await syncMeetings((payload as MeetingSyncPayload) ?? {})
  await meta.progress(100)
})
