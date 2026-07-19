import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { newRequestId, sha256 } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'
import { verifyToken } from '@/lib/auth/mfa'
import { hashBackupCode } from '@/lib/auth/mfa'

export const dynamic = 'force-dynamic'

function problem(
  status: number,
  title: string,
  detail: string,
  requestId: string,
) {
  return NextResponse.json(
    { type: 'about:blank', title, status, detail, requestId },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

function clientMeta(req: Request): { ip: string | null; userAgent: string | null } {
  const headers = req.headers
  const xff = headers.get('x-forwarded-for')
  const ip =
    (xff ? xff.split(',')[0]!.trim() : '') ||
    headers.get('x-real-ip') ||
    null
  const userAgent = headers.get('user-agent') || null
  return { ip, userAgent }
}

/**
 * POST /api/auth/mfa/verify-challenge
 *
 * Body: { challengeId, token } OR { challengeId, backupCode }
 *
 * Verifies the TOTP token (or backup code) against the user's confirmed
 * MFADevice. On success: marks the challenge `verified` and returns
 * `{ ok: true, mfaToken }` — the client uses `mfaToken` to complete the
 * NextAuth credentials login (the authorize function skips the MFA gate
 * when mfaToken is present and matches a verified challenge).
 *
 * After 5 failed attempts the challenge is marked `failed`.
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  const { ip, userAgent } = clientMeta(req)
  try {
    const body = await req.json().catch(() => ({}))
    const { challengeId, token, backupCode } = body as {
      challengeId?: string
      token?: string
      backupCode?: string
    }

    if (!challengeId) {
      return problem(400, 'Missing challengeId', 'A challenge id is required.', requestId)
    }
    if (!token && !backupCode) {
      return problem(400, 'Missing token', 'A TOTP token or backup code is required.', requestId)
    }

    const challenge = await db.mFAChallenge.findUnique({
      where: { challenge: challengeId },
    })
    if (!challenge) {
      return problem(404, 'Invalid challenge', 'Challenge not found.', requestId)
    }
    if (challenge.status !== 'pending') {
      return problem(410, 'Challenge closed', `Challenge is ${challenge.status}.`, requestId)
    }
    if (challenge.expiresAt.getTime() < Date.now()) {
      await db.mFAChallenge.update({
        where: { id: challenge.id },
        data: { status: 'expired' },
      })
      return problem(410, 'Challenge expired', 'Please sign in again.', requestId)
    }
    if (challenge.attempts >= 5) {
      await db.mFAChallenge.update({
        where: { id: challenge.id },
        data: { status: 'failed' },
      })
      return problem(429, 'Too many attempts', 'Too many failed attempts. Sign in again.', requestId)
    }

    // Load the user's confirmed MFADevice.
    const device = await db.mFADevice.findFirst({
      where: { userId: challenge.userId, confirmed: true },
    })
    if (!device) {
      // No device — fail the challenge.
      await db.mFAChallenge.update({
        where: { id: challenge.id },
        data: { status: 'failed' },
      })
      return problem(409, 'MFA not enabled', 'No MFA device is registered.', requestId)
    }

    let verified = false
    let usedBackupCodeId: string | null = null

    if (token) {
      verified = verifyToken(device.secret, String(token))
    } else if (backupCode) {
      const hashed = hashBackupCode(String(backupCode))
      const match = await db.mFABackupCode.findFirst({
        where: { userId: challenge.userId, code: hashed, usedAt: null },
      })
      if (match) {
        verified = true
        usedBackupCodeId = match.id
      }
    }

    if (!verified) {
      // Increment attempts; flip to failed at the threshold.
      const newAttempts = challenge.attempts + 1
      await db.mFAChallenge.update({
        where: { id: challenge.id },
        data: {
          attempts: newAttempts,
          ...(newAttempts >= 5 ? { status: 'failed' } : {}),
        },
      })
      await auditLog({
        action: 'user.mfa.verify_challenge_failed',
        entityType: 'User',
        entityId: challenge.userId,
        actorId: challenge.userId,
        ip,
        userAgent,
        outcome: 'failure',
        reason: 'Invalid TOTP token or backup code',
      })
      return problem(
        400,
        'Invalid token',
        `The code is incorrect. ${5 - newAttempts} attempts remaining.`,
        requestId,
      )
    }

    // Burn the backup code if one was used.
    if (usedBackupCodeId) {
      await db.mFABackupCode.update({
        where: { id: usedBackupCodeId },
        data: { usedAt: new Date() },
      })
    }

    await db.mFAChallenge.update({
      where: { id: challenge.id },
      data: { status: 'verified' },
    })
    await db.mFADevice.update({
      where: { id: device.id },
      data: { lastUsedAt: new Date() },
    })

    await auditLog({
      action: 'user.mfa.verify_challenge_succeeded',
      entityType: 'User',
      entityId: challenge.userId,
      actorId: challenge.userId,
      ip,
      userAgent,
      outcome: 'success',
      after: { usedBackupCode: !!usedBackupCodeId },
    })

    // The `mfaToken` returned to the client is the challenge's token. The
    // NextAuth authorize function will look it up by `challenge` field and
    // verify its status is `verified` for this user.
    return NextResponse.json({
      ok: true,
      mfaToken: challenge.challenge,
      message: 'MFA verified. Completing sign-in…',
    })
  } catch (err) {
    // sha256 is referenced here so the import is preserved for future use
    // (e.g. opaque session-continuation tokens).
    void sha256
    console.error('[POST /api/auth/mfa/verify-challenge]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
