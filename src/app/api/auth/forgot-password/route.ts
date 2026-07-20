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
 * POST /api/auth/forgot-password
 *
 * Body: { email }
 *
 * Generates a 15-minute PasswordResetToken (32-byte hex) and emails a reset
 * link to `${NEXTAUTH_URL}/auth/reset-password?token=...`. Returns a generic
 * `{ ok: true }` whether or not the email exists (no enumeration).
 *
 * Rate limited: 3 per hour per email.
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  const { ip, userAgent } = clientMeta(req)
  try {
    const body = await req.json().catch(() => ({}))
    const { email: rawEmail } = body as { email?: string }
    const email = (rawEmail || '').trim().toLowerCase()

    if (!EMAIL_RE.test(email)) {
      return problem(400, 'Invalid email', 'A valid email is required.', requestId)
    }

    // Rate limit: 3 / hour / email. Apply regardless of whether the user
    // exists so we don't leak via timing.
    const rl = await rateLimit(`forgot-password:${email}`, 3, 60 * 60 * 1000)
    if (!rl.allowed) {
      return problem(
        429,
        'Too Many Requests',
        `Too many reset requests. Retry after ${rl.retryAfter}s.`,
        requestId,
        { retryAfter: rl.retryAfter },
      )
    }

    const user = await db.user.findUnique({ where: { email } })
    if (!user) {
      // No email enumeration — return a generic ok.
      return NextResponse.json({
        ok: true,
        message: 'If the email exists, a reset link has been sent.',
      })
    }

    const token = randomBytes(32).toString('hex')
    await db.passwordResetToken.create({
      data: {
        email,
        token,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    })

    await auditLog({
      action: 'user.password_reset_requested',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
      ip,
      userAgent,
      outcome: 'success',
    })

    const resetLink = `${appBaseUrl()}/auth/reset-password?token=${token}`
    await sendEmail({
      to: email,
      subject: 'Reset your Coterie password',
      text: `We received a request to reset your Coterie password.

Click the link below to choose a new one (expires in 15 minutes):
${resetLink}

If you didn't request this, you can safely ignore this email.`,
      html: `<p>We received a request to reset your Coterie password.</p>
<p><a href="${resetLink}">Click here to choose a new password</a>.</p>
<p style="color:#888">This link expires in 15 minutes. If you didn't request this, you can safely ignore this email.</p>`,
    })

    return NextResponse.json({
      ok: true,
      message: 'If the email exists, a reset link has been sent.',
    })
  } catch (err) {
    console.error('[POST /api/auth/forgot-password]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
