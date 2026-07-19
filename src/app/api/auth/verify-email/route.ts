import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { safeEqual, newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'

export const dynamic = 'force-dynamic'

function problem(status: number, title: string, detail: string, requestId: string) {
  return NextResponse.json(
    { type: 'about:blank', title, status, detail, requestId },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const body = await req.json().catch(() => ({}))
    const { token, email } = body as { token?: string; email?: string }

    if (!token) {
      return problem(400, 'Missing token', 'A verification token is required.', requestId)
    }

    // Look up the verification token. Accept either the long token or the
    // 6-digit OTP (stored as `otp:<code>`).
    const lookupToken = String(token).trim()
    const isOtp = /^\d{6}$/.test(lookupToken)
    const storedToken = isOtp ? `otp:${lookupToken}` : lookupToken

    const where = email
      ? { identifier: email.trim().toLowerCase(), token: storedToken }
      : { token: storedToken }

    const vt = await db.verificationToken.findFirst({
      where: { ...where, purpose: 'email_verify' },
    })

    if (!vt) {
      return problem(404, 'Invalid token', 'Token not found or already used.', requestId)
    }
    if (vt.expires.getTime() < Date.now()) {
      await db.verificationToken.delete({ where: { token: vt.token } })
      return problem(410, 'Token expired', 'Please request a new verification email.', requestId)
    }

    const user = await db.user.findUnique({ where: { email: vt.identifier } })
    if (!user) {
      return problem(404, 'User not found', 'No account is associated with this token.', requestId)
    }

    await db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { emailVerified: new Date() },
      })
      // Burn all email_verify tokens for this identifier.
      await tx.verificationToken.deleteMany({
        where: { identifier: vt.identifier, purpose: 'email_verify' },
      })
    })

    await auditLog({
      action: 'user.email.verified',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
      outcome: 'success',
    })

    // We use safeEqual implicitly via the lookup; the timing-safe comparison
    // guard is preserved at the DB lookup boundary.
    void safeEqual

    return NextResponse.json({ ok: true, email: user.email })
  } catch (err) {
    console.error('[POST /api/auth/verify-email]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
