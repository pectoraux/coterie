/**
 * cleanup-worker
 *
 * Periodic data-hygiene job. Runs every 24h (registered by `WorkerRunner`).
 *
 * Cleanup targets (all idempotent — safe to re-run):
 *   1. Sessions revoked > 30 days ago.
 *   2. Verification tokens past their `expires` date.
 *   3. Meeting proofs past their `expiresAt` (marks `verified` meetings as
 *      `expired` so they no longer count toward partnership cycle payouts).
 *   4. Audit logs older than 1 year (configurable via `CLEANUP_AUDIT_RETENTION_DAYS`).
 *   5. Orphaned outbox events — `state='dispatched'` AND older than 7 days
 *      (configurable via `CLEANUP_OUTBOX_RETENTION_DAYS`).
 *
 * All deletions are batched (default 500 rows per pass) and audited with a
 * summary count. The worker never throws — failures in one cleanup target
 * are logged but don't stop the next target.
 *
 * Job type: `cleanup.run`.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { registerWorker } from '../registry'

const DEFAULT_BATCH = 500
const SESSION_RETENTION_DAYS = 30
const DEFAULT_AUDIT_RETENTION_DAYS = 365
const DEFAULT_OUTBOX_RETENTION_DAYS = 7

interface CleanupRunPayload {
  /** Override the default 30-day session retention. */
  sessionRetentionDays?: number
  /** Override the default 365-day audit log retention. */
  auditRetentionDays?: number
  /** Override the default 7-day outbox retention. */
  outboxRetentionDays?: number
  /** Restrict to a single target — for admin-triggered spot cleans. */
  target?: 'sessions' | 'tokens' | 'meetings' | 'audit' | 'outbox'
}

interface CleanupResult {
  sessions: number
  tokens: number
  meetings: number
  audit: number
  outbox: number
}

async function cleanupSessions(retentionDays: number): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000)
  // Only delete sessions that have been revoked — active sessions are
  // never touched by the cleanup worker.
  const result = await db.session.deleteMany({
    where: {
      revokedAt: { not: null, lt: cutoff },
    },
    take: DEFAULT_BATCH,
  })
  return result.count
}

async function cleanupTokens(): Promise<number> {
  const now = new Date()
  const result = await db.verificationToken.deleteMany({
    where: { expires: { lt: now } },
    take: DEFAULT_BATCH,
  })
  return result.count
}

async function cleanupMeetings(): Promise<number> {
  const now = new Date()
  // Meetings past their `expiresAt` — flip from `verified` → `expired`
  // (proofs are no longer valid for payout consideration).
  const result = await db.meeting.updateMany({
    where: {
      state: 'verified',
      expiresAt: { lt: now },
    },
    data: { state: 'expired' },
  })
  return result.count
}

async function cleanupAuditLogs(retentionDays: number): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000)
  const result = await db.auditLog.deleteMany({
    where: { createdAt: { lt: cutoff } },
    take: DEFAULT_BATCH,
  })
  return result.count
}

async function cleanupOrphanedOutbox(retentionDays: number): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000)
  // Outbox events that have been dispatched are no longer needed by the
  // dispatcher — keep them for `retentionDays` so the audit trail stays
  // queryable, then drop them.
  const result = await db.outboxEvent.deleteMany({
    where: {
      state: 'dispatched',
      createdAt: { lt: cutoff },
    },
    take: DEFAULT_BATCH,
  })
  return result.count
}

async function runCleanup(payload: CleanupRunPayload): Promise<CleanupResult> {
  const sessionRetentionDays =
    payload.sessionRetentionDays ?? SESSION_RETENTION_DAYS
  const auditRetentionDays =
    payload.auditRetentionDays ??
    Number(process.env.CLEANUP_AUDIT_RETENTION_DAYS ?? DEFAULT_AUDIT_RETENTION_DAYS)
  const outboxRetentionDays =
    payload.outboxRetentionDays ??
    Number(process.env.CLEANUP_OUTBOX_RETENTION_DAYS ?? DEFAULT_OUTBOX_RETENTION_DAYS)

  const target = payload.target
  const result: CleanupResult = {
    sessions: 0,
    tokens: 0,
    meetings: 0,
    audit: 0,
    outbox: 0,
  }

  const run = async (
    name: keyof CleanupResult,
    fn: () => Promise<number>,
  ): Promise<void> => {
    try {
      result[name] = await fn()
    } catch (err: any) {
      // Log the failure but keep going — a transient DB error on one
      // target shouldn't abort the whole cleanup.
      auditLog({
        action: 'cleanup.run.target_failed',
        entityType: 'CleanupRun',
        entityId: name,
        actorId: null,
        outcome: 'failure',
        reason: err?.message ?? String(err),
      }).catch(() => {
        /* swallow */
      })
    }
  }

  if (!target || target === 'sessions') await run('sessions', () => cleanupSessions(sessionRetentionDays))
  if (!target || target === 'tokens') await run('tokens', () => cleanupTokens())
  if (!target || target === 'meetings') await run('meetings', () => cleanupMeetings())
  if (!target || target === 'audit') await run('audit', () => cleanupAuditLogs(auditRetentionDays))
  if (!target || target === 'outbox') await run('outbox', () => cleanupOrphanedOutbox(outboxRetentionDays))

  auditLog({
    action: 'cleanup.run',
    entityType: 'CleanupRun',
    entityId: new Date().toISOString().slice(0, 10),
    actorId: null,
    outcome: 'success',
    after: {
      ...result,
      sessionRetentionDays,
      auditRetentionDays,
      outboxRetentionDays,
      target: target ?? 'all',
    },
  }).catch(() => {
    /* swallow */
  })

  return result
}

registerWorker('cleanup.run', async (payload, meta) => {
  const opts = (payload as CleanupRunPayload) ?? {}
  await runCleanup(opts)
  await meta.progress(100)
})
