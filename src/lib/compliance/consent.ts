/**
 * Consent management — GDPR Art. 6 + 7, CCPA opt-in/opt-out.
 *
 * Every data-processing activity that requires consent (marketing
 * email, analytics tracking, third-party data sharing, etc.) is
 * declared as a `purpose` key. Consent is recorded in the
 * `ConsentRecord` table — one row per (user, purpose) — with a
 * timestamp + the privacy-policy version the user consented to.
 *
 * Withdrawal flips `granted=false` (it does NOT delete the row —
 * the audit trail of "consented on X, withdrawn on Y" is required
 * by GDPR Art. 7(1)).
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'

export type ConsentPurpose =
  | 'marketing.email'
  | 'marketing.push'
  | 'analytics.tracking'
  | 'analytics.performance'
  | 'verification.evidence'
  | 'payment.processing'
  | 'third_party.share'
  | 'cookies.optional'

export const ALL_CONSENT_PURPOSES: readonly ConsentPurpose[] = [
  'marketing.email',
  'marketing.push',
  'analytics.tracking',
  'analytics.performance',
  'verification.evidence',
  'payment.processing',
  'third_party.share',
  'cookies.optional',
]

/**
 * Required vs optional purposes. Required purposes (e.g.
 * `payment.processing`) are necessary for the service to function —
 * the user cannot withdraw consent for them (they can only delete
 * their account). Optional purposes can be toggled freely.
 */
export const REQUIRED_PURPOSES: readonly ConsentPurpose[] = [
  'payment.processing',
  'verification.evidence',
]

export interface RecordConsentOptions {
  /** The privacy policy version the user is consenting to (e.g. `2025-01`). */
  policyVersion?: string
  /** Where the consent was collected (signup form, settings page, etc.). */
  source?: 'signup' | 'settings' | 'cookie_banner' | 'import' | 'api'
  /** Request metadata for the audit log. */
  ip?: string
  userAgent?: string
  requestId?: string
}

/**
 * Record (or update) the user's consent for a given purpose. If a
 * row already exists for (userId, purpose), it's updated — the
 * `createdAt` is preserved (first consent), `granted` is flipped.
 *
 * Also writes an `auditLog` row so the consent history is fully
 * traceable.
 */
export async function recordConsent(
  userId: string,
  purpose: ConsentPurpose,
  granted: boolean,
  opts: RecordConsentOptions = {},
): Promise<void> {
  const existing = await db.consentRecord.findUnique({
    where: { userId_purpose: { userId, purpose } },
  })

  if (existing) {
    await db.consentRecord.update({
      where: { id: existing.id },
      data: {
        granted,
        policyVersion: opts.policyVersion ?? existing.policyVersion,
        source: opts.source ?? existing.source,
        ip: opts.ip ?? existing.ip,
        userAgent: opts.userAgent ?? existing.userAgent,
      },
    })
  } else {
    await db.consentRecord.create({
      data: {
        userId,
        purpose,
        granted,
        policyVersion: opts.policyVersion,
        source: opts.source,
        ip: opts.ip,
        userAgent: opts.userAgent,
      },
    })
  }

  await auditLog({
    action: 'consent.record',
    entityType: 'ConsentRecord',
    entityId: `${userId}:${purpose}`,
    actorId: userId,
    ip: opts.ip ?? null,
    userAgent: opts.userAgent ?? null,
    requestId: opts.requestId ?? null,
    outcome: 'success',
    after: { granted, policyVersion: opts.policyVersion, source: opts.source },
  }).catch(() => {
    /* swallow — audit failures must never block consent */
  })
}

/**
 * Return the current consent state for a (user, purpose). Returns
 * `false` if no record exists (default-deny — the user hasn't
 * opted in yet).
 *
 * Required purposes always return `true` (they're necessary for the
 * service — the user accepted them at signup).
 */
export async function getConsent(
  userId: string,
  purpose: ConsentPurpose,
): Promise<boolean> {
  if (REQUIRED_PURPOSES.includes(purpose)) return true
  const row = await db.consentRecord.findUnique({
    where: { userId_purpose: { userId, purpose } },
    select: { granted: true },
  })
  return row?.granted ?? false
}

/**
 * Return all consent records for a user (for the privacy-settings UI).
 */
export async function getAllConsent(
  userId: string,
): Promise<Array<{ purpose: ConsentPurpose; granted: boolean; policyVersion: string | null; createdAt: Date }>> {
  const rows = await db.consentRecord.findMany({
    where: { userId },
    orderBy: { purpose: 'asc' },
  })
  return rows.map((r) => ({
    purpose: r.purpose as ConsentPurpose,
    granted: r.granted,
    policyVersion: r.policyVersion,
    createdAt: r.createdAt,
  }))
}

/**
 * Withdraw consent for a purpose. Refuses to withdraw required
 * purposes — the caller should disable the UI toggle for those.
 *
 * Throws `Error('Cannot withdraw required purpose: ...')` if the
 * caller attempts to withdraw a required purpose.
 */
export async function withdrawConsent(
  userId: string,
  purpose: ConsentPurpose,
  opts: RecordConsentOptions = {},
): Promise<void> {
  if (REQUIRED_PURPOSES.includes(purpose)) {
    throw new Error(
      `Cannot withdraw required purpose: ${purpose}. Delete the account instead.`,
    )
  }
  await recordConsent(userId, purpose, false, { ...opts, source: opts.source ?? 'settings' })
}
