import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { randomBytes, newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'

export const dynamic = 'force-dynamic'

function problem(status: number, title: string, detail: string, requestId: string) {
  return NextResponse.json(
    { type: 'about:blank', title, status, detail, requestId },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Generate a fresh email-verification token (long token + 6-digit OTP) for the
 * supplied email. Idempotent: burns any prior `email_verify` tokens for the
 * same identifier before issuing new ones. In dev the OTP + link are logged.
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const body = await req.json().catch(() => ({}))
    const { email } = body as { email?: string }
    const trimmedEmail = (email || '').trim().toLowerCase()

    if (!EMAIL_RE.test(trimmedEmail)) {
      return problem(400, 'Invalid email', 'A valid email is required.', requestId)
    }

    const user = await db.user.findUnique({ where: { email: trimmedEmail } })
    if (!user) {
      // Don't leak whether the email exists — return a generic ok.
      return NextResponse.json({ ok: true })
    }
    if (user.emailVerified) {
      return problem(409, 'Already verified', 'This email is already verified.', requestId)
    }

    const otp = String(Math.floor(100000 + Math.random() * 900000))
    const longToken = randomBytes(32).toString('hex')

    await db.$transaction(async (tx) => {
      // Burn prior tokens for this identifier.
      await tx.verificationToken.deleteMany({
        where: { identifier: trimmedEmail, purpose: 'email_verify' },
      })
      await tx.verificationToken.create({
        data: {
          identifier: trimmedEmail,
          token: longToken,
          expires: new Date(Date.now() + 24 * 60 * 60 * 1000),
          purpose: 'email_verify',
        },
      })
      await tx.verificationToken.create({
        data: {
          identifier: trimmedEmail,
          token: `otp:${otp}`,
          expires: new Date(Date.now() + 60 * 60 * 1000),
          purpose: 'email_verify',
        },
      })
    })

    await auditLog({
      action: 'user.email.verification_resent',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
      outcome: 'success',
    })

    if (process.env.NODE_ENV !== 'production' || !process.env.SMTP_HOST) {
      console.log('────── resend email-verify ──────')
      console.log(`To:   ${trimmedEmail}`)
      console.log(`OTP:  ${otp}`)
      console.log(
        `Link: ${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/auth/signin?verify=${longToken}`,
      )
      console.log('─────────────────────────────────')
    }

    return NextResponse.json({
      ok: true,
      // Expose the OTP in non-production so the dev onboarding flow can
      // auto-fill it. In prod the user reads it from their inbox.
      devOtp: process.env.NODE_ENV !== 'production' ? otp : undefined,
    })
  } catch (err) {
    console.error('[POST /api/auth/resend-verification]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
