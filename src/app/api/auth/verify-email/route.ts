import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { safeEqual, newRequestId } from '@/lib/crypto'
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
    await db.emailVerificationAttempt.create({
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
 * POST /api/auth/verify-email
 *
 * Body:
 *   - { token }       — verify by the long token string
 *   - { email, code } — verify by email + 6-digit OTP code
 *   - { token, email } — legacy form: token can be the long token OR a 6-digit
 *                       OTP (treated as `code`)
 *
 * Checks (in order):
 *   1. Token exists in `EmailVerificationToken` (new flow) — falls back to
 *      the legacy `VerificationToken` table for backwards compat with the
 *      existing `/api/auth/signup` endpoint.
 *   2. Not expired (24h).
 *   3. Not already used.
 *   4. attempts < 5 (brute force protection).
 *
 * On success: sets `User.emailVerified = now()`, marks the token as used,
 * writes an audit log, and returns `{ ok: true }`. On failure: increments
 * attempts, writes an EmailVerificationAttempt row.
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  const { ip, userAgent } = clientMeta(req)
  try {
    const body = await req.json().catch(() => ({}))
    const { token, email, code } = body as {
      token?: string
      email?: string
      code?: string
    }

    const emailNorm = email ? email.trim().toLowerCase() : undefined
    const tokenStr = token ? String(token).trim() : ''
    const codeStr = code ? String(code).trim() : ''

    // The OTP can be passed as `code` (preferred) OR as `token` (legacy form
    // — the onboarding wizard posts `{ token: '123456', email: '...' }`).
    const otpCandidate = codeStr || (tokenStr && /^\d{6}$/.test(tokenStr) ? tokenStr : '')

    if (!tokenStr && !otpCandidate) {
      return problem(400, 'Missing token', 'A verification token or code is required.', requestId)
    }

    // ── 1. Try the new EmailVerificationToken table first ────────────────
    let evRow: Awaited<ReturnType<typeof db.emailVerificationToken.findFirst>> = null
    if (tokenStr && !otpCandidate) {
      evRow = await db.emailVerificationToken.findUnique({
        where: { token: tokenStr },
      })
    } else if (emailNorm && otpCandidate) {
      // Find the latest unused OTP for this email.
      evRow = await db.emailVerificationToken.findFirst({
        where: { email: emailNorm, code: otpCandidate, usedAt: null },
        orderBy: { createdAt: 'desc' },
      })
    }

    if (evRow) {
      if (evRow.usedAt) {
        await recordAttempt({
          email: evRow.email,
          ip,
          userAgent,
          success: false,
          reason: 'Token already used',
        })
        return problem(410, 'Token used', 'This verification link has already been used.', requestId)
      }
      if (evRow.expiresAt.getTime() < Date.now()) {
        await recordAttempt({
          email: evRow.email,
          ip,
          userAgent,
          success: false,
          reason: 'Token expired',
        })
        return problem(410, 'Token expired', 'Please request a new verification email.', requestId)
      }
      if (evRow.attempts >= 5) {
        await recordAttempt({
          email: evRow.email,
          ip,
          userAgent,
          success: false,
          reason: 'Too many attempts',
        })
        return problem(429, 'Too many attempts', 'Too many failed attempts. Request a new code.', requestId)
      }

      const user = await db.user.findUnique({ where: { email: evRow.email } })
      if (!user) {
        return problem(404, 'User not found', 'No account is associated with this token.', requestId)
      }

      await db.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { emailVerified: new Date() },
        })
        await tx.emailVerificationToken.update({
          where: { id: evRow.id },
          data: { usedAt: new Date() },
        })
      })

      await auditLog({
        action: 'user.email_verified',
        entityType: 'User',
        entityId: user.id,
        actorId: user.id,
        ip,
        userAgent,
        outcome: 'success',
      })
      await recordAttempt({
        email: evRow.email,
        ip,
        userAgent,
        success: true,
      })

      return NextResponse.json({ ok: true, email: user.email })
    }

    // ── 2. Fall back to the legacy VerificationToken table ───────────────
    // The legacy /api/auth/signup endpoint stores `otp:<code>` rows here.
    const storedToken = otpCandidate ? `otp:${otpCandidate}` : tokenStr
    const legacyWhere = emailNorm
      ? { identifier: emailNorm, token: storedToken }
      : { token: storedToken }
    const vt = await db.verificationToken.findFirst({
      where: { ...legacyWhere, purpose: 'email_verify' },
    })
    if (vt) {
      if (vt.expires.getTime() < Date.now()) {
        await db.verificationToken.delete({ where: { token: vt.token } }).catch(() => {})
        await recordAttempt({
          email: vt.identifier,
          ip,
          userAgent,
          success: false,
          reason: 'Legacy token expired',
        })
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
        await tx.verificationToken.deleteMany({
          where: { identifier: vt.identifier, purpose: 'email_verify' },
        })
      })
      await auditLog({
        action: 'user.email_verified',
        entityType: 'User',
        entityId: user.id,
        actorId: user.id,
        ip,
        userAgent,
        outcome: 'success',
      })
      return NextResponse.json({ ok: true, email: user.email })
    }

    // ── 3. Increment attempts on any matching new-flow token ────────────
    if (emailNorm) {
      const anyRow = await db.emailVerificationToken.findFirst({
        where: { email: emailNorm, usedAt: null },
        orderBy: { createdAt: 'desc' },
      })
      if (anyRow) {
        await db.emailVerificationToken.update({
          where: { id: anyRow.id },
          data: { attempts: { increment: 1 } },
        })
        await recordAttempt({
          email: emailNorm,
          ip,
          userAgent,
          success: false,
          reason: 'Invalid token/code',
        })
      }
    }

    // `safeEqual` is referenced here so the import is preserved (it's
    // available for future constant-time comparison work).
    void safeEqual

    return problem(404, 'Invalid token', 'Token not found or already used.', requestId)
  } catch (err) {
    console.error('[POST /api/auth/verify-email]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
