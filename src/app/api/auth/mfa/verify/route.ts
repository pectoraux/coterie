import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'
import { getCurrentUser } from '@/lib/auth/session'
import {
  verifyToken,
  generateBackupCodes,
  hashBackupCode,
} from '@/lib/auth/mfa'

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

/**
 * POST /api/auth/mfa/verify
 *
 * Body: { secret, token, name? }
 *
 * Verifies a TOTP token against the supplied secret. On success: persists a
 * confirmed MFADevice row, generates 10 single-use backup codes (hashed),
 * enables MFA on the User, and returns the backup codes (one-time display).
 *
 * Auth required.
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const user = await getCurrentUser()
    if (!user) {
      return problem(401, 'Unauthorized', 'Authentication required.', requestId)
    }

    const body = await req.json().catch(() => ({}))
    const { secret, token, name } = body as {
      secret?: string
      token?: string
      name?: string
    }

    if (!secret || typeof secret !== 'string') {
      return problem(400, 'Missing secret', 'A TOTP secret is required.', requestId)
    }
    if (!token || typeof token !== 'string') {
      return problem(400, 'Missing token', 'A 6-digit TOTP token is required.', requestId)
    }

    // If MFA is already enabled, refuse — disable first.
    const existing = await db.mFADevice.findFirst({
      where: { userId: user.id, confirmed: true },
    })
    if (existing) {
      return problem(409, 'MFA already enabled', 'Disable MFA first to re-enroll.', requestId)
    }

    if (!verifyToken(secret, token)) {
      await auditLog({
        action: 'user.mfa.verify_failed',
        entityType: 'User',
        entityId: user.id,
        actorId: user.id,
        outcome: 'failure',
        reason: 'Invalid TOTP token',
      })
      return problem(400, 'Invalid token', 'The code is incorrect. Try again.', requestId)
    }

    // Generate backup codes (plaintext returned to the user; hashes stored).
    const backupCodes = generateBackupCodes(10)

    await db.$transaction(async (tx) => {
      // Remove any prior unconfirmed device for this user (defensive).
      await tx.mFADevice.deleteMany({
        where: { userId: user.id, confirmed: false },
      })
      await tx.mFADevice.create({
        data: {
          userId: user.id,
          name: name?.trim() || 'Authenticator app',
          secret,
          confirmed: true,
        },
      })
      // Store hashed backup codes.
      await tx.mFABackupCode.createMany({
        data: backupCodes.map((c) => ({
          userId: user.id,
          code: hashBackupCode(c),
        })),
      })
      await tx.user.update({
        where: { id: user.id },
        data: { mfaEnabled: true },
      })
    })

    await auditLog({
      action: 'user.mfa.enabled',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
      outcome: 'success',
      after: { deviceName: name?.trim() || 'Authenticator app' },
    })

    return NextResponse.json({
      ok: true,
      backupCodes,
      // One-time display warning.
      message: 'Save these backup codes in a safe place. They will not be shown again.',
    })
  } catch (err) {
    console.error('[POST /api/auth/mfa/verify]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
