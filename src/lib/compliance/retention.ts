/**
 * Data retention enforcement.
 *
 * `enforceRetentionPolicies()` is called by the cleanup worker on a
 * daily schedule. It deletes data older than the retention periods
 * declared in `getDataRetentionPolicy()`.
 *
 * Each policy is idempotent — safe to re-run. Deletions are batched
 * (default 500 rows per pass) to avoid locking the table.
 *
 * For storage objects (verification evidence media), the storage
 * lifecycle manager (`src/lib/storage/lifecycle.ts`) handles
 * transitions + deletion on the storage provider side — this module
 * only deletes the DB rows.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { logger } from '@/lib/observability/logger'
import { getDataRetentionPolicy } from './gdpr'

export interface RetentionEnforcementResult {
  sessions: number
  tokens: number
  meetings: number
  auditLogs: number
  outboxEvents: number
  messages: number
  notifications: number
  webhookEvents: number
  ranAt: string
}

const BATCH_SIZE = 500

async function deleteSessionsOlderThan(days: number): Promise<number> {
  const cutoff = new Date(Date.now() - days * 86_400_000)
  // Only delete sessions that have been revoked — active sessions are
  // never touched by retention (they're cleaned up by the auth flow).
  const result = await db.session.deleteMany({
    where: { revokedAt: { not: null, lt: cutoff } },
    take: BATCH_SIZE,
  })
  return result.count
}

async function deleteExpiredTokens(): Promise<number> {
  const result = await db.verificationToken.deleteMany({
    where: { expires: { lt: new Date() } },
    take: BATCH_SIZE,
  })
  return result.count
}

async function expireOldMeetings(): Promise<number> {
  // Meetings past their `expiresAt` — flip from `verified` → `expired`.
  const result = await db.meeting.updateMany({
    where: { state: 'verified', expiresAt: { lt: new Date() } },
    data: { state: 'expired' },
  })
  return result.count
}

async function deleteOldAuditLogs(years: number): Promise<number> {
  const cutoff = new Date(Date.now() - years * 365 * 86_400_000)
  const result = await db.auditLog.deleteMany({
    where: { createdAt: { lt: cutoff } },
    take: BATCH_SIZE,
  })
  return result.count
}

async function deleteOldOutboxEvents(days: number): Promise<number> {
  const cutoff = new Date(Date.now() - days * 86_400_000)
  const result = await db.outboxEvent.deleteMany({
    where: { state: 'dispatched', createdAt: { lt: cutoff } },
    take: BATCH_SIZE,
  })
  return result.count
}

async function deleteOldMessages(days: number): Promise<number> {
  // GDPR data minimization — delete messages older than the retention
  // period. This is a HARD delete (the conversation history is gone).
  // The conversation row itself is preserved (so the conversation
  // still appears in the user's inbox, just empty).
  const cutoff = new Date(Date.now() - days * 86_400_000)
  const result = await db.message.deleteMany({
    where: { createdAt: { lt: cutoff } },
    take: BATCH_SIZE,
  })
  return result.count
}

async function deleteOldNotifications(): Promise<number> {
  // Notifications older than 90 days + already read.
  const cutoff = new Date(Date.now() - 90 * 86_400_000)
  const result = await db.notification.deleteMany({
    where: { readAt: { not: null, lt: cutoff } },
    take: BATCH_SIZE,
  })
  return result.count
}

async function deleteOldWebhookEvents(): Promise<number> {
  // Processed webhook events older than 30 days.
  const cutoff = new Date(Date.now() - 30 * 86_400_000)
  const result = await db.webhookEvent.deleteMany({
    where: { processed: true, receivedAt: { lt: cutoff } },
    take: BATCH_SIZE,
  })
  return result.count
}

/**
 * Run every retention policy. Idempotent — safe to re-run.
 *
 * Each policy is wrapped in try/catch — a failure in one policy
 * (e.g. DB timeout on a large table) doesn't abort the others.
 *
 * The result is audited as a single `retention.run` audit log entry.
 */
export async function enforceRetentionPolicies(): Promise<RetentionEnforcementResult> {
  const policy = getDataRetentionPolicy()
  const result: RetentionEnforcementResult = {
    sessions: 0,
    tokens: 0,
    meetings: 0,
    auditLogs: 0,
    outboxEvents: 0,
    messages: 0,
    notifications: 0,
    webhookEvents: 0,
    ranAt: new Date().toISOString(),
  }

  const run = async (
    name: keyof Omit<RetentionEnforcementResult, 'ranAt'>,
    fn: () => Promise<number>,
  ): Promise<void> => {
    try {
      result[name] = await fn()
    } catch (err: any) {
      logger.warn(`[retention] ${name} failed`, { err: err?.message })
      await auditLog({
        action: 'retention.run.target_failed',
        entityType: 'RetentionRun',
        entityId: name,
        actorId: null,
        outcome: 'failure',
        reason: err?.message ?? String(err),
      }).catch(() => {
        /* swallow */
      })
    }
  }

  await run('sessions', () => deleteSessionsOlderThan(policy.sessions))
  await run('tokens', () => deleteExpiredTokens())
  await run('meetings', () => expireOldMeetings())
  await run('auditLogs', () => deleteOldAuditLogs(policy.auditLogs))
  await run('outboxEvents', () => deleteOldOutboxEvents(policy.outboxEvents))
  await run('messages', () => deleteOldMessages(policy.messages))
  await run('notifications', () => deleteOldNotifications())
  await run('webhookEvents', () => deleteOldWebhookEvents())

  await auditLog({
    action: 'retention.run',
    entityType: 'RetentionRun',
    entityId: new Date().toISOString().slice(0, 10),
    actorId: null,
    outcome: 'success',
    after: { ...result, policy },
  }).catch(() => {
    /* swallow */
  })

  return result
}
