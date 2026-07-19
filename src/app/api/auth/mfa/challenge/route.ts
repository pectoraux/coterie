import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'
import { verifyPassword } from '@/lib/crypto'
import { generateChallenge } from '@/lib/auth/mfa'
import { rateLimit } from '@/lib/redis/rate-limiter'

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
 * POST /api/auth/mfa/challenge
 *
 * Body: { email, password }
 *
 * Pre-flight login check: verifies the email + password WITHOUT creating a
 * session. If the user has MFA enabled, creates an MFAChallenge row and
 * returns `{ mfaRequired: true, challengeId }`. If MFA is not enabled,
 * returns `{ mfaRequired: false }` — the client then proceeds with the
 * normal NextAuth form POST.
 *
 * Rate limited: 10 per minute per IP+email (login-attempt throttle).
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  const { ip, userAgent } = clientMeta(req)
  try {
    const body = await req.json().catch(() => ({}))
    const { email: rawEmail, password } = body as {
      email?: string
      password?: string
    }
    const email = (rawEmail || '').trim().toLowerCase()

    if (!email || !password) {
      return problem(400, 'Missing credentials', 'Email and password are required.', requestId)
    }

    // Rate limit: 10 / minute / IP+email (login-attempt throttle).
    const rlKey = `mfa-challenge:${ip || 'unknown'}::${email}`
    const rl = await rateLimit(rlKey, 10, 60 * 1000)
    if (!rl.allowed) {
      return problem(
        429,
        'Too Many Requests',
        `Too many attempts. Retry after ${rl.retryAfter}s.`,
        requestId,
        { retryAfter: rl.retryAfter },
      )
    }

    const user = await db.user.findUnique({ where: { email } })
    if (!user || !user.passwordHash) {
      // Generic 401 — don't leak whether the email exists.
      return problem(401, 'Invalid credentials', 'Invalid email or password.', requestId)
    }
    if (user.status === 'locked' || user.status === 'suspended') {
      return problem(403, 'Account unavailable', 'This account is locked or suspended.', requestId)
    }
    const passwordOk = await verifyPassword(password, user.passwordHash)
    if (!passwordOk) {
      await auditLog({
        action: 'user.signin',
        entityType: 'User',
        entityId: user.id,
        actorId: user.id,
        ip,
        userAgent,
        outcome: 'failure',
        reason: 'Invalid password (MFA challenge)',
      })
      return problem(401, 'Invalid credentials', 'Invalid email or password.', requestId)
    }

    if (!user.mfaEnabled) {
      // No MFA — let the client proceed with the normal NextAuth flow.
      return NextResponse.json({ mfaRequired: false })
    }

    // Create an MFAChallenge — the client must solve it within 5 minutes.
    const challengeToken = generateChallenge()
    const challenge = await db.mFAChallenge.create({
      data: {
        userId: user.id,
        challenge: challengeToken,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      },
    })

    await auditLog({
      action: 'user.mfa.challenge_issued',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
      ip,
      userAgent,
      outcome: 'success',
    })

    return NextResponse.json({
      mfaRequired: true,
      challengeId: challenge.challenge,
      userId: user.id,
      // 5 minute window for the user to enter the TOTP code.
      expiresIn: 300,
    })
  } catch (err) {
    console.error('[POST /api/auth/mfa/challenge]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
