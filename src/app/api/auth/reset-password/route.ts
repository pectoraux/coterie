import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { hashPassword, newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'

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

async function recordAttempt(params: {
  email: string
  ip: string | null
  userAgent: string | null
  success: boolean
  reason?: string
}) {
  try {
    await db.passwordResetAttempt.create({
      data: {
        email: params.email,
        ip: params.ip,
        userAgent: params.userAgent,
        success: params.success,
        reason: params.reason ?? null,
      },
    })
  } catch {
    /* best-effort */
  }
}

/**
 * POST /api/auth/reset-password
 *
 * Body: { token, newPassword }
 *
 * Verifies the password-reset token (15-min expiry, max 5 attempts), updates
 * the user's passwordHash, marks the token as used, and revokes every active
 * Session row for the user (forcing re-login on every device).
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  const { ip, userAgent } = clientMeta(req)
  try {
    const body = await req.json().catch(() => ({}))
    const { token, newPassword } = body as { token?: string; newPassword?: string }

    if (!token || typeof token !== 'string') {
      return problem(400, 'Missing token', 'A reset token is required.', requestId)
    }
    if (!newPassword || newPassword.length < 8) {
      return problem(400, 'Weak password', 'Password must be at least 8 characters.', requestId)
    }

    const row = await db.passwordResetToken.findUnique({
      where: { token: token.trim() },
    })
    if (!row) {
      return problem(404, 'Invalid token', 'Token not found.', requestId)
    }
    if (row.usedAt) {
      return problem(410, 'Token used', 'This reset link has already been used.', requestId)
    }
    if (row.expiresAt.getTime() < Date.now()) {
      return problem(410, 'Token expired', 'Please request a new reset link.', requestId)
    }
    if (row.attempts >= 5) {
      await recordAttempt({
        email: row.email,
        ip,
        userAgent,
        success: false,
        reason: 'Too many attempts',
      })
      return problem(429, 'Too many attempts', 'Too many failed attempts. Request a new reset link.', requestId)
    }

    const user = await db.user.findUnique({ where: { email: row.email } })
    if (!user) {
      return problem(404, 'User not found', 'No account is associated with this token.', requestId)
    }

    const newHash = await hashPassword(newPassword)

    await db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: newHash },
      })
      await tx.passwordResetToken.update({
        where: { id: row.id },
        data: { usedAt: new Date() },
      })
      // Invalidate ALL sessions for this user.
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      })
    })

    await auditLog({
      action: 'user.password_reset',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
      ip,
      userAgent,
      outcome: 'success',
    })
    await recordAttempt({
      email: row.email,
      ip,
      userAgent,
      success: true,
    })

    return NextResponse.json({
      ok: true,
      message: 'Password reset. Please sign in.',
    })
  } catch (err) {
    console.error('[POST /api/auth/reset-password]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
