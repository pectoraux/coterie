/**
 * Identity verification service (L4).
 *
 * The service layer orchestrates:
 *   - `requestVerification` — creates an `IdentityVerification` row +
 *     `IdentityDocument` row + `VerificationAttempt` row, calls the
 *     resolved provider, updates status based on the result.
 *   - `getVerificationStatus` — returns the user's current verification
 *     state (most-recent verification + summary counts).
 *   - `getTrustScore` — computes a 0–100 trust score from identity
 *     status, account age, transaction history, rating history and
 *     verification badges.
 *   - `expireVerifications` — marks verifications past their
 *     `expiresAt` as `expired` (called by a cron worker).
 *   - `adminApproveManual` / `adminRejectManual` — admin actions on
 *     verifications queued for manual review.
 *
 * Server-only. Uses `import { db } from '@/lib/db'` and
 * `import { auditLog } from '@/lib/audit'`.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { sha256 } from '@/lib/crypto'
import { getIdentityProvider, providerForDocumentType } from './registry'
import type {
  IdentityDocumentData,
  IdentityDocumentImages,
  IdentityDocumentType,
  IdentityVerifyResult,
} from './provider'

const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_VERIFICATION_TTL_DAYS = 365

export interface RequestVerificationInput {
  userId: string
  documentType: IdentityDocumentType
  documentData: IdentityDocumentData
  images?: IdentityDocumentImages
  /** Override the provider (e.g. force `manual` for beta). Defaults to document-type resolution. */
  providerName?: string
  ip?: string
  userAgent?: string
  actorId?: string
}

export interface RequestVerificationResult {
  verificationId: string
  documentId: string
  attemptId: string
  status: string
  verified: boolean
  trustScoreBoost: number
  providerReference?: string
  failureReason?: string
}

/**
 * Submit a document for identity verification. Creates the
 * `IdentityVerification`, `IdentityDocument`, and `VerificationAttempt`
 * rows atomically, then calls the provider. The provider result updates
 * the verification status. If the provider returns `verified=true` the
 * verification is marked `verified` + `verifiedAt=now` + `expiresAt=now+365d`.
 */
export async function requestVerification(
  input: RequestVerificationInput,
): Promise<RequestVerificationResult> {
  const provider = input.providerName
    ? getIdentityProvider(input.providerName)
    : providerForDocumentType(input.documentType)

  // Hash the document number before persistence — we never store raw
  // PII numbers. The hash lets us detect re-submissions without leaking
  // the actual number.
  const documentNumberHash = sha256(
    `${input.documentType}:${input.documentData.documentNumber.trim()}`,
  )

  // Call the provider BEFORE the transaction so a slow provider doesn't
  // hold a write lock. The result is persisted inside the transaction.
  let providerResult: IdentityVerifyResult
  try {
    providerResult = await provider.verify(
      input.documentType,
      input.documentData,
      input.images,
    )
  } catch (err) {
    // Infrastructure error — record as a failed attempt and re-throw.
    providerResult = {
      verified: false,
      trustScoreBoost: 0,
      failureReason:
        err instanceof Error ? `Provider error: ${err.message}` : 'Provider error',
    }
  }

  const now = new Date()
  const expiresAt = providerResult.verified
    ? new Date(now.getTime() + DEFAULT_VERIFICATION_TTL_DAYS * DAY_MS)
    : null

  const result = await db.$transaction(async (tx) => {
    const verification = await tx.identityVerification.create({
      data: {
        userId: input.userId,
        provider: provider.name,
        documentType: input.documentType,
        status: providerResult.verified ? 'verified' : 'submitted',
        trustScoreBoost: providerResult.trustScoreBoost,
        verifiedAt: providerResult.verified ? now : null,
        expiresAt,
      },
    })

    const document = await tx.identityDocument.create({
      data: {
        verificationId: verification.id,
        documentType: input.documentType,
        documentNumber: documentNumberHash,
        holderName: input.documentData.holderName,
        dateOfBirth: input.documentData.dateOfBirth ?? null,
        nationality: input.documentData.nationality ?? null,
        gender: input.documentData.gender ?? null,
        frontImageRef: input.images?.frontImageRef ?? null,
        backImageRef: input.images?.backImageRef ?? null,
        selfieImageRef: input.images?.selfieImageRef ?? null,
        extractedData: providerResult.extractedData
          ? JSON.stringify(providerResult.extractedData)
          : null,
      },
    })

    const attempt = await tx.verificationAttempt.create({
      data: {
        verificationId: verification.id,
        provider: provider.name,
        status: providerResult.verified ? 'success' : 'failed',
        providerReference: providerResult.providerReference ?? null,
        rawResponse: providerResult.extractedData
          ? JSON.stringify(providerResult.extractedData)
          : null,
        failureReason: providerResult.failureReason ?? null,
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
      },
    })

    // Link the document + attempt back to the verification.
    await tx.identityVerification.update({
      where: { id: verification.id },
      data: {
        documentId: document.id,
        attemptId: attempt.id,
      },
    })

    await auditLog({
      action: providerResult.verified
        ? 'identity.verified'
        : 'identity.submitted',
      entityType: 'IdentityVerification',
      entityId: verification.id,
      actorId: input.actorId ?? input.userId,
      before: null,
      after: {
        userId: input.userId,
        documentType: input.documentType,
        provider: provider.name,
        status: verification.status,
        verified: providerResult.verified,
        trustScoreBoost: providerResult.trustScoreBoost,
      },
      tx,
    })

    return { verification, document, attempt }
  })

  return {
    verificationId: result.verification.id,
    documentId: result.document.id,
    attemptId: result.attempt.id,
    status: result.verification.status,
    verified: providerResult.verified,
    trustScoreBoost: providerResult.trustScoreBoost,
    providerReference: providerResult.providerReference,
    failureReason: providerResult.failureReason,
  }
}

export interface VerificationStatusResult {
  /** Most-recent verification (any status) or null. */
  current: {
    id: string
    documentType: string
    provider: string
    status: string
    verifiedAt: string | null
    expiresAt: string | null
    createdAt: string
  } | null
  /** Highest-status verification (verified > submitted > pending > rejected > expired). */
  verified: {
    id: string
    documentType: string
    provider: string
    verifiedAt: string
    expiresAt: string | null
    trustScoreBoost: number
  } | null
  counts: {
    total: number
    verified: number
    pending: number
    rejected: number
    expired: number
  }
}

/**
 * Return the user's current identity-verification state. Reads the most
 * recent verification row + aggregate counts.
 */
export async function getVerificationStatus(
  userId: string,
): Promise<VerificationStatusResult> {
  const [current, verified, counts] = await Promise.all([
    db.identityVerification.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    }),
    db.identityVerification.findFirst({
      where: { userId, status: 'verified' },
      orderBy: { verifiedAt: 'desc' },
    }),
    db.identityVerification.groupBy({
      by: ['status'],
      where: { userId },
      _count: { _all: true },
    }),
  ])

  const countMap: Record<string, number> = {}
  for (const row of counts) countMap[row.status] = row._count._all

  return {
    current: current
      ? {
          id: current.id,
          documentType: current.documentType,
          provider: current.provider,
          status: current.status,
          verifiedAt: current.verifiedAt?.toISOString() ?? null,
          expiresAt: current.expiresAt?.toISOString() ?? null,
          createdAt: current.createdAt.toISOString(),
        }
      : null,
    verified: verified
      ? {
          id: verified.id,
          documentType: verified.documentType,
          provider: verified.provider,
          verifiedAt: verified.verifiedAt!.toISOString(),
          expiresAt: verified.expiresAt?.toISOString() ?? null,
          trustScoreBoost: verified.trustScoreBoost,
        }
      : null,
    counts: {
      total: Object.values(countMap).reduce((a, b) => a + b, 0),
      verified: countMap['verified'] ?? 0,
      pending: (countMap['pending'] ?? 0) + (countMap['submitted'] ?? 0),
      rejected: countMap['rejected'] ?? 0,
      expired: countMap['expired'] ?? 0,
    },
  }
}

export interface TrustScoreResult {
  score: number // 0–100
  factors: Array<{
    name: string
    contribution: number
    description: string
  }>
}

/**
 * Compute a 0–100 trust score for a user. The score is a weighted sum
 * of positive factors (identity verification, account age, transaction
 * history, rating history, verification badges) clamped to [0, 100].
 *
 * Weights (sum = 100):
 *   - Identity verification status:        35
 *   - Account age (days since signup):      15
 *   - Transaction history (success count):  15
 *   - Rating history (avg rating received): 15
 *   - Verification badges count:            10
 *   - MFA enabled:                          10
 */
export async function getTrustScore(userId: string): Promise<TrustScoreResult> {
  const factors: TrustScoreResult['factors'] = []

  // 1. Identity verification status (max 35)
  const identityVerification = await db.identityVerification.findFirst({
    where: { userId, status: 'verified' },
    orderBy: { verifiedAt: 'desc' },
  })
  let identityContribution = 0
  if (identityVerification) {
    identityContribution = Math.min(35, 20 + identityVerification.trustScoreBoost)
  }
  factors.push({
    name: 'identity_verification',
    contribution: identityContribution,
    description: identityVerification
      ? `Verified via ${identityVerification.provider} (+${identityVerification.trustScoreBoost} boost)`
      : 'No verified identity on file',
  })

  // 2. Account age (max 15) — 0 at signup, 15 at 90 days.
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { createdAt: true, mfaEnabled: true },
  })
  let ageContribution = 0
  if (user) {
    const ageDays = Math.max(
      0,
      Math.floor((Date.now() - user.createdAt.getTime()) / DAY_MS),
    )
    ageContribution = Math.min(15, Math.round((ageDays / 90) * 15))
    factors.push({
      name: 'account_age',
      contribution: ageContribution,
      description: `${ageDays} days since signup`,
    })
  } else {
    factors.push({
      name: 'account_age',
      contribution: 0,
      description: 'User not found',
    })
  }

  // 3. Transaction history (max 15) — +1 per successful transaction, capped at 15.
  const txCount = await db.walletTransaction.count({
    where: { userId, status: 'completed' },
  })
  const txContribution = Math.min(15, txCount)
  factors.push({
    name: 'transaction_history',
    contribution: txContribution,
    description: `${txCount} completed transactions`,
  })

  // 4. Rating history (max 15) — average rating received scaled to 0–15.
  const ratingAgg = await db.rating.aggregate({
    where: { rateeId: userId },
    _avg: { average: true },
    _count: { _all: true },
  })
  let ratingContribution = 0
  if (ratingAgg._count._all > 0 && ratingAgg._avg.average != null) {
    // average is 0–5; scale to 0–15 (avg 5 → 15, avg 3 → 9, avg 0 → 0).
    ratingContribution = Math.round((ratingAgg._avg.average / 5) * 15)
  }
  factors.push({
    name: 'rating_history',
    contribution: ratingContribution,
    description:
      ratingAgg._count._all > 0
        ? `${ratingAgg._count._all} ratings, avg ${ratingAgg._avg.average?.toFixed(2) ?? '0.00'}/5`
        : 'No ratings received yet',
  })

  // 5. Verification badges (max 10) — +2 per badge, capped at 10.
  const badgeCount = await db.verificationBadge.count({
    where: { userId, status: 'verified' },
  })
  const badgeContribution = Math.min(10, badgeCount * 2)
  factors.push({
    name: 'verification_badges',
    contribution: badgeContribution,
    description: `${badgeCount} verification badges`,
  })

  // 6. MFA enabled (max 10).
  const mfaContribution = user?.mfaEnabled ? 10 : 0
  factors.push({
    name: 'mfa_enabled',
    contribution: mfaContribution,
    description: user?.mfaEnabled ? 'MFA enabled' : 'MFA not enabled',
  })

  const rawScore = factors.reduce((sum, f) => sum + f.contribution, 0)
  const score = Math.max(0, Math.min(100, rawScore))

  return { score, factors }
}

/**
 * Mark all verifications whose `expiresAt` is in the past as `expired`.
 * Called by the cleanup worker (cron). Returns the number of rows
 * updated.
 */
export async function expireVerifications(): Promise<number> {
  const now = new Date()
  const result = await db.identityVerification.updateMany({
    where: {
      status: 'verified',
      expiresAt: { lt: now },
    },
    data: { status: 'expired' },
  })
  return result.count
}

/**
 * Admin action: manually approve a verification that was queued for
 * manual review (provider=`manual`). Sets status=`verified`, applies
 * the trust-score boost, and audits the action.
 */
export async function adminApproveManual(params: {
  verificationId: string
  actorId: string
  trustScoreBoost?: number
  reason?: string
}): Promise<{ ok: true }> {
  const boost = params.trustScoreBoost ?? 20
  await db.$transaction(async (tx) => {
    const before = await tx.identityVerification.findUnique({
      where: { id: params.verificationId },
    })
    if (!before) {
      throw new Error('Verification not found.')
    }
    if (before.status === 'verified') {
      throw new Error('Verification is already verified.')
    }

    const now = new Date()
    const expiresAt = new Date(
      now.getTime() + DEFAULT_VERIFICATION_TTL_DAYS * DAY_MS,
    )
    await tx.identityVerification.update({
      where: { id: params.verificationId },
      data: {
        status: 'verified',
        trustScoreBoost: boost,
        verifiedAt: now,
        expiresAt,
      },
    })
    await tx.verificationAttempt.create({
      data: {
        verificationId: params.verificationId,
        provider: 'manual',
        status: 'success',
        providerReference: `admin:${params.actorId}`,
        rawResponse: JSON.stringify({ reason: params.reason ?? null }),
        ip: null,
        userAgent: null,
      },
    })
    await auditLog({
      action: 'identity.admin.approve',
      entityType: 'IdentityVerification',
      entityId: params.verificationId,
      actorId: params.actorId,
      before: { status: before.status, trustScoreBoost: before.trustScoreBoost },
      after: { status: 'verified', trustScoreBoost: boost, expiresAt },
      reason: params.reason ?? null,
      tx,
    })
  })
  return { ok: true }
}

/**
 * Admin action: manually reject a verification. Sets status=`rejected`
 * and records the reason.
 */
export async function adminRejectManual(params: {
  verificationId: string
  actorId: string
  reason: string
}): Promise<{ ok: true }> {
  await db.$transaction(async (tx) => {
    const before = await tx.identityVerification.findUnique({
      where: { id: params.verificationId },
    })
    if (!before) {
      throw new Error('Verification not found.')
    }
    await tx.identityVerification.update({
      where: { id: params.verificationId },
      data: { status: 'rejected' },
    })
    await tx.verificationAttempt.create({
      data: {
        verificationId: params.verificationId,
        provider: 'manual',
        status: 'failed',
        providerReference: `admin:${params.actorId}`,
        failureReason: params.reason,
        rawResponse: JSON.stringify({ reason: params.reason }),
        ip: null,
        userAgent: null,
      },
    })
    await auditLog({
      action: 'identity.admin.reject',
      entityType: 'IdentityVerification',
      entityId: params.verificationId,
      actorId: params.actorId,
      before: { status: before.status },
      after: { status: 'rejected' },
      reason: params.reason,
      tx,
    })
  })
  return { ok: true }
}
