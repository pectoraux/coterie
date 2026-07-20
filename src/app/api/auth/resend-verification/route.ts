import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { randomBytes, newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'
import { rateLimit } from '@/lib/redis/rate-limiter'
import { sendEmail, appBaseUrl } from '@/lib/email'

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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function genOtp(): string {
  const n = randomBytes(4).readUInt32BE(0) % 1_000_000
  return String(n).padStart(6, '0')
}

/**
 * POST /api/auth/resend-verification
 *
 * Body: { email }
 *
 * Generates a fresh EmailVerificationToken (long token + 6-digit OTP) for the
 * supplied email. Idempotent: burns any prior unused tokens for the same
 * email before issuing new ones.
 *
 * Rate limited: 3 per hour per email. Returns a generic `{ ok: true }` when
 * the user isn't found (no email enumeration).
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const body = await req.json().catch(() => ({}))
    const { email: rawEmail } = body as { email?: string }
    const email = (rawEmail || '').trim().toLowerCase()

    if (!EMAIL_RE.test(email)) {
      return problem(400, 'Invalid email', 'A valid email is required.', requestId)
    }

    // Rate limit: 3 / hour / email.
    const rl = await rateLimit(`resend-verify:${email}`, 3, 60 * 60 * 1000)
    if (!rl.allowed) {
      return problem(
        429,
        'Too Many Requests',
        `Too many resend requests. Retry after ${rl.retryAfter}s.`,
        requestId,
        { retryAfter: rl.retryAfter },
      )
    }

    const user = await db.user.findUnique({ where: { email } })
    if (!user) {
      // Don't leak whether the email exists — return a generic ok.
      return NextResponse.json({ ok: true })
    }
    if (user.emailVerified) {
      return problem(409, 'Already verified', 'This email is already verified.', requestId)
    }

    const otp = genOtp()
    const longToken = randomBytes(32).toString('hex')

    await db.$transaction(async (tx) => {
      // Burn prior tokens for this email.
      await tx.emailVerificationToken.deleteMany({ where: { email } })
      await tx.emailVerificationToken.create({
        data: {
          email,
          token: longToken,
          code: otp,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      })
    })

    await auditLog({
      action: 'user.email_verification_resent',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
      outcome: 'success',
    })

    const verifyLink = `${appBaseUrl()}/auth/signin?verify=${longToken}`
    await sendEmail({
      to: email,
      subject: 'Your Coterie verification code',
      text: `Your new Coterie verification code is ${otp}.

Or click the link below:
${verifyLink}

This code expires in 24 hours.`,
      html: `<p>Your new Coterie verification code is:</p>
<p style="font-size:24px;font-weight:700;letter-spacing:6px">${otp}</p>
<p>Or click <a href="${verifyLink}">this link</a>.</p>
<p style="color:#888">This code expires in 24 hours.</p>`,
    })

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
