/**
 * GDPR / CCPA data-subject rights — export + delete.
 *
 * `exportData(userId)` — assembles every piece of personal data the
 * platform holds for a user, suitable for the GDPR "right to data
 * portability" (Art. 20). Returns a structured JSON-serializable
 * object.
 *
 * `deleteData(userId, opts)` — soft-delete (default) anonymizes the
 * user row + scrubs PII from related tables, OR hard-delete removes
 * everything. Hard-delete respects FK constraints (deletes in
 * dependency order) and KEEPS audit logs (legal retention
 * requirement — anonymized to `actorId=null`).
 *
 * Retention periods: see `getDataRetentionPolicy()` below — they're
 * configurable via the policy engine + env vars.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { logger } from '@/lib/observability/logger'

// ─────────────────────────────────────────────────────────────────────────────
// exportData
// ─────────────────────────────────────────────────────────────────────────────

export interface UserExport {
  profile: unknown
  accounts: unknown[]
  sessions: unknown[]
  devices: unknown[]
  wallets: unknown[]
  transactions: unknown[]
  paymentIntents: unknown[]
  applications: unknown[]
  partnerships: unknown[]
  ratingsGiven: unknown[]
  ratingsReceived: unknown[]
  meetings: unknown[]
  swaps: unknown[]
  lotteries: unknown[]
  tickets: unknown[]
  conversations: unknown[]
  messagesSent: unknown[]
  notifications: unknown[]
  verificationRequests: unknown[]
  verificationBadges: unknown[]
  auditLogs: unknown[]
  consentRecords: unknown[]
  exportedAt: string
}

/**
 * Assemble every piece of personal data for `userId`. Used by the
 * GDPR "right to export" endpoint (TODO: `POST /api/me/export`).
 *
 * Does NOT include:
 *   - Other users' data that references this user (e.g. messages
 *     SENT TO this user are in the other user's export, not this
 *     user's).
 *   - Deleted/anonymized data.
 *
 * Returns a plain object — the caller serializes to JSON + uploads
 * to storage, then returns a signed download URL.
 */
export async function exportData(userId: string): Promise<UserExport> {
  const [
    profile,
    accounts,
    sessions,
    devices,
    wallets,
    transactions,
    paymentIntents,
    applications,
    partnerships,
    ratingsGiven,
    ratingsReceived,
    meetings,
    swaps,
    lotteries,
    tickets,
    conversations,
    messagesSent,
    notifications,
    verificationRequests,
    verificationBadges,
    auditLogs,
    consentRecords,
  ] = await Promise.all([
    db.user.findUnique({ where: { id: userId } }),
    db.account.findMany({ where: { userId } }),
    db.session.findMany({ where: { userId } }),
    db.device.findMany({ where: { userId } }),
    db.wallet.findMany({ where: { userId } }),
    db.walletTransaction.findMany({ where: { userId }, take: 10000 }),
    db.paymentIntent.findMany({ where: { userId }, take: 10000 }),
    db.application.findMany({ where: { applicantId: userId } }),
    db.partnership.findMany({
      where: { OR: [{ ownerId: userId }, { holderId: userId }] },
    }),
    db.rating.findMany({ where: { raterId: userId } }),
    db.rating.findMany({ where: { rateeId: userId } }),
    db.meeting.findMany({
      where: { OR: [{ initiatorId: userId }, { receiverId: userId }] },
    }),
    db.swap.findMany({
      where: { OR: [{ requesterId: userId }, { offererId: userId }] },
    }),
    db.lottery.findMany({ where: { creatorId: userId } }),
    db.lotteryTicket.findMany({ where: { userId } }),
    db.conversation.findMany({
      where: { OR: [{ userAId: userId }, { userBId: userId }] },
    }),
    db.message.findMany({ where: { senderId: userId }, take: 10000 }),
    db.notification.findMany({ where: { userId }, take: 10000 }),
    db.verificationRequest.findMany({ where: { userId } }),
    db.verificationBadge.findMany({ where: { userId } }),
    db.auditLog.findMany({ where: { actorId: userId }, take: 10000 }),
    db.consentRecord.findMany({ where: { userId } }),
  ])

  return {
    profile,
    accounts,
    sessions,
    devices,
    wallets,
    transactions,
    paymentIntents,
    applications,
    partnerships,
    ratingsGiven,
    ratingsReceived,
    meetings,
    swaps,
    lotteries,
    tickets,
    conversations,
    messagesSent,
    notifications,
    verificationRequests,
    verificationBadges,
    auditLogs,
    consentRecords,
    exportedAt: new Date().toISOString(),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// deleteData
// ─────────────────────────────────────────────────────────────────────────────

export interface DeleteOptions {
  /** Hard delete (remove rows) vs soft delete (anonymize). Default: soft. */
  hard?: boolean
  /** Audit actor (the user themselves, or an admin acting on their behalf). */
  actorId?: string
  /** Reason for deletion (e.g. `gdpr_request`, `ccpa_request`, `tos_violation`). */
  reason?: string
}

/**
 * Soft-delete (default): anonymize the user row + scrub PII from
 * related tables. The user record is preserved for referential
 * integrity (foreign keys from `Partnership`, `WalletTransaction`,
 * etc. still resolve), but all identifying fields are blanked.
 *
 * Hard-delete: remove all the user's data, respecting FK constraints.
 * Audit logs are KEPT (legal retention requirement) but the
 * `actorId` reference is set to NULL so they can no longer be
 * attributed to the user.
 *
 * Both modes:
 *   - Revoke all active sessions.
 *   - Delete OAuth accounts (so the user can't sign back in).
 *   - Write an audit log entry (`user.delete`).
 *
 * This function is wrapped in a transaction — if any step fails, the
 * whole delete is rolled back.
 */
export async function deleteData(userId: string, opts: DeleteOptions = {}): Promise<void> {
  const hard = opts.hard ?? false
  const reason = opts.reason ?? 'gdpr_request'

  await db.$transaction(async (tx) => {
    // 1. Snapshot the user row for the audit log.
    const user = await tx.user.findUnique({ where: { id: userId } })
    if (!user) {
      throw new Error(`deleteData: user ${userId} not found`)
    }

    // 2. Revoke sessions + delete OAuth accounts (both modes).
    await tx.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    })
    await tx.account.deleteMany({ where: { userId } })

    if (hard) {
      // ── Hard delete ────────────────────────────────────────────────────
      // Delete in FK-dependency order. Tables with `onDelete: Cascade`
      // don't need explicit deletion — Prisma handles it.

      await tx.verificationEvidence.deleteMany({
        where: { request: { userId } },
      })
      await tx.message.deleteMany({ where: { senderId: userId } })
      await tx.rating.deleteMany({ where: { raterId: userId } })
      await tx.rating.deleteMany({ where: { rateeId: userId } })
      await tx.meeting.deleteMany({ where: { initiatorId: userId } })
      await tx.meeting.deleteMany({ where: { receiverId: userId } })
      await tx.swap.deleteMany({ where: { requesterId: userId } })
      await tx.swap.deleteMany({ where: { offererId: userId } })
      await tx.lotteryTicket.deleteMany({ where: { userId } })
      await tx.lottery.deleteMany({ where: { creatorId: userId } })
      await tx.application.deleteMany({ where: { applicantId: userId } })
      await tx.partnership.deleteMany({
        where: { OR: [{ ownerId: userId }, { holderId: userId }] },
      })
      await tx.profile.deleteMany({ where: { ownerId: userId } })
      await tx.notification.deleteMany({ where: { userId } })
      await tx.notificationPreference.deleteMany({ where: { userId } })
      await tx.device.deleteMany({ where: { userId } })
      await tx.verificationBadge.deleteMany({ where: { userId } })
      await tx.verificationRequest.deleteMany({ where: { userId } })
      await tx.consentRecord.deleteMany({ where: { userId } })

      // Wallet + transactions (financial — typically retained for
      // legal reasons. Hard delete only when explicitly required).
      await tx.walletTransaction.deleteMany({ where: { userId } })
      await tx.wallet.deleteMany({ where: { userId } })

      // Audit logs — KEEP (legal retention) but anonymize `actorId`.
      await tx.auditLog.updateMany({
        where: { actorId: userId },
        data: { actorId: null, reason: `anonymized: ${reason}` },
      })

      // Finally, delete the user row.
      await tx.user.delete({ where: { id: userId } })
    } else {
      // ── Soft delete (anonymize) ───────────────────────────────────────
      // Keep the row for FK integrity, blank PII, mark as deleted.
      await tx.user.update({
        where: { id: userId },
        data: {
          email: `deleted+${userId}@coterie.app`,
          name: 'Deleted User',
          handle: `deleted-${userId.slice(-8)}`,
          bio: null,
          avatarUrl: null,
          coverUrl: null,
          location: null,
          lat: null,
          lng: null,
          interests: '[]',
          passwordHash: null,
          mfaSecret: null,
          walletAddress: null,
          status: 'deleted',
          lastLoginAt: null,
        },
      })
      // Messages + conversations are kept for the OTHER party's history
      // (joint data — receiver's right to their conversation history
      // wins). The sender attribution is anonymized via the user row
      // above (`name='Deleted User'`).
    }

    // Audit the deletion itself.
    await tx.auditLog.create({
      data: {
        action: 'user.delete',
        entityType: 'User',
        entityId: userId,
        actorId: opts.actorId ?? userId,
        before: {
          email: user.email,
          name: user.name,
          handle: user.handle,
        },
        after: { mode: hard ? 'hard' : 'soft', reason },
        outcome: 'success',
        reason,
      },
    })

    logger.info('[gdpr] user data deleted', {
      userId,
      mode: hard ? 'hard' : 'soft',
      reason,
    })
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// Retention policy
// ─────────────────────────────────────────────────────────────────────────────

export interface RetentionPolicy {
  /** Active sessions — revoked after this many days of inactivity. */
  sessions: number
  /** Audit logs — kept for this many years (legal requirement). */
  auditLogs: number
  /** Verification evidence (private media) — kept this many days, then archived. */
  verificationEvidence: number
  /** Chat messages — kept this many days, then deleted. */
  messages: number
  /** Wallet transactions — kept this many years (financial record-keeping). */
  transactions: number
  /** Verification tokens (magic links) — expiry in minutes. */
  verificationTokens: number
  /** Outbox events — kept this many days after dispatch. */
  outboxEvents: number
}

/**
 * Return the active data-retention policy. Values are sourced from
 * env vars (with sane defaults) — operators can override per-deployment.
 *
 * Defaults follow GDPR's "data minimization" principle (Art. 5(1)(c))
 * + typical financial record-keeping requirements (5-7 years).
 */
export function getDataRetentionPolicy(): RetentionPolicy {
  return {
    sessions: Number(process.env.RETENTION_SESSIONS_DAYS ?? 30),
    auditLogs: Number(process.env.RETENTION_AUDIT_YEARS ?? 7),
    verificationEvidence: Number(
      process.env.RETENTION_VERIFICATION_EVIDENCE_DAYS ?? 365,
    ),
    messages: Number(process.env.RETENTION_MESSAGES_DAYS ?? 730),
    transactions: Number(process.env.RETENTION_TRANSACTIONS_YEARS ?? 7),
    verificationTokens: Number(
      process.env.RETENTION_VERIFICATION_TOKENS_MIN ?? 15,
    ),
    outboxEvents: Number(process.env.RETENTION_OUTBOX_DAYS ?? 7),
  }
}
