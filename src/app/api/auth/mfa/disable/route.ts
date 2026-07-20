import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'
import { getCurrentUser } from '@/lib/auth/session'
import { verifyPassword } from '@/lib/crypto'
import { verifyToken } from '@/lib/auth/mfa'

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
 * POST /api/auth/mfa/disable
 *
 * Body: { password, token }
 *
 * Verifies the user's password + a current TOTP token from their
 * authenticator app, then disables MFA (deletes MFADevice + backup codes,
 * sets `User.mfaEnabled = false`). All active sessions are revoked — they'll
 * need to sign in again.
 *
 * Auth required.
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  const { ip, userAgent } = clientMeta(req)
  try {
    const user = await getCurrentUser()
    if (!user) {
      return problem(401, 'Unauthorized', 'Authentication required.', requestId)
    }

    const body = await req.json().catch(() => ({}))
    const { password, token, backupCode } = body as {
      password?: string
      token?: string
      backupCode?: string
    }

    if (!password) {
      return problem(400, 'Missing password', 'Your password is required to disable MFA.', requestId)
    }

    const dbUser = await db.user.findUnique({ where: { id: user.id } })
    if (!dbUser || !dbUser.passwordHash) {
      return problem(404, 'User not found', 'Account has no password set.', requestId)
    }
    const passwordOk = await verifyPassword(password, dbUser.passwordHash)
    if (!passwordOk) {
      await auditLog({
        action: 'user.mfa.disable_failed',
        entityType: 'User',
        entityId: user.id,
        actorId: user.id,
        ip,
        userAgent,
        outcome: 'failure',
        reason: 'Invalid password',
      })
      return problem(401, 'Invalid password', 'Password is incorrect.', requestId)
    }

    const device = await db.mFADevice.findFirst({
      where: { userId: user.id, confirmed: true },
    })
    if (!device) {
      // MFA already disabled — idempotent no-op.
      return NextResponse.json({ ok: true, message: 'MFA is not enabled.' })
    }

    // Verify the TOTP token (or backup code).
    let secondFactorOk = false
    if (token) {
      secondFactorOk = verifyToken(device.secret, String(token))
    } else if (backupCode) {
      // Look up the backup code by hash.
      const { hashBackupCode } = await import('@/lib/auth/mfa')
      const hashed = hashBackupCode(String(backupCode))
      const match = await db.mFABackupCode.findFirst({
        where: { userId: user.id, code: hashed, usedAt: null },
      })
      if (match) {
        // Burn the backup code.
        await db.mFABackupCode.update({
          where: { id: match.id },
          data: { usedAt: new Date() },
        })
        secondFactorOk = true
      }
    }

    if (!secondFactorOk) {
      await auditLog({
        action: 'user.mfa.disable_failed',
        entityType: 'User',
        entityId: user.id,
        actorId: user.id,
        ip,
        userAgent,
        outcome: 'failure',
        reason: 'Invalid TOTP token or backup code',
      })
      return problem(401, 'Invalid token', 'The TOTP code or backup code is incorrect.', requestId)
    }

    await db.$transaction(async (tx) => {
      await tx.mFADevice.deleteMany({ where: { userId: user.id } })
      await tx.mFABackupCode.deleteMany({ where: { userId: user.id } })
      await tx.user.update({
        where: { id: user.id },
        data: { mfaEnabled: false },
      })
      // Revoke all active sessions.
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      })
    })

    await auditLog({
      action: 'user.mfa.disabled',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
      ip,
      userAgent,
      outcome: 'success',
    })

    return NextResponse.json({ ok: true, message: 'MFA disabled. Please sign in again.' })
  } catch (err) {
    console.error('[POST /api/auth/mfa/disable]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
