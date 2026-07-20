import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { newRequestId, randomBytes } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'
import { rateLimit } from '@/lib/redis/rate-limiter'
import { getSMSProvider } from '@/lib/sms'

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

function genOtp(): string {
  const n = randomBytes(4).readUInt32BE(0) % 1_000_000
  return String(n).padStart(6, '0')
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
 * POST /api/auth/verify-phone
 *
 * Body shapes:
 *   - { userId, code }    — verify a pending phone OTP
 *   - { userId, phone }   — send a fresh OTP (rate-limited: 3 / 10 min / user)
 *
 * Phone verification flow:
 *   1. User signs up with a phone number → register route creates a
 *      PhoneVerification row + sends the OTP via SMS.
 *   2. User enters the OTP → this endpoint verifies it.
 *   3. On success: marks the row `verified`, sets `User.phone` if a phone
 *      column exists (or stores the verification as audit only).
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  const { ip, userAgent } = clientMeta(req)
  try {
    const body = await req.json().catch(() => ({}))
    const { userId, code, phone } = body as {
      userId?: string
      code?: string
      phone?: string
    }

    if (!userId) {
      return problem(400, 'Missing userId', 'A userId is required.', requestId)
    }

    const user = await db.user.findUnique({ where: { id: userId } })
    if (!user) {
      return problem(404, 'User not found', 'No such user.', requestId)
    }

    // ── Mode A: send a fresh OTP ─────────────────────────────────────────
    if (phone) {
      const rl = await rateLimit(`phone-otp:${userId}`, 3, 10 * 60 * 1000)
      if (!rl.allowed) {
        return problem(
          429,
          'Too Many Requests',
          `Too many OTP requests. Retry after ${rl.retryAfter}s.`,
          requestId,
          { retryAfter: rl.retryAfter },
        )
      }
      const provider = getSMSProvider()
      if (!provider.verifyPhone(phone)) {
        return problem(
          400,
          'Invalid phone',
          'Phone must be E.164 format, e.g. +233244000000.',
          requestId,
        )
      }
      const otp = genOtp()
      const row = await db.phoneVerification.create({
        data: {
          userId,
          phone,
          code: otp,
          provider: provider.id,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      })
      const smsResult = await provider.sendSms(
        phone,
        `Your Coterie verification code is ${otp}. It expires in 10 minutes.`,
      )
      await auditLog({
        action: 'user.phone_otp_sent',
        entityType: 'User',
        entityId: userId,
        actorId: userId,
        ip,
        userAgent,
        outcome: smsResult.status === 'sent' ? 'success' : 'failure',
        after: { phone, provider: provider.id, messageId: smsResult.messageId },
      })
      return NextResponse.json({
        ok: true,
        phoneVerificationId: row.id,
        status: smsResult.status,
        devOtp: process.env.NODE_ENV !== 'production' && smsResult.status === 'sent' ? otp : undefined,
      })
    }

    // ── Mode B: verify an OTP ───────────────────────────────────────────
    if (!code) {
      return problem(400, 'Missing code', 'A 6-digit code is required.', requestId)
    }
    const codeStr = String(code).trim()
    if (!/^\d{6}$/.test(codeStr)) {
      return problem(400, 'Invalid code', 'Code must be 6 digits.', requestId)
    }

    // Find the latest pending phone verification for this user.
    const row = await db.phoneVerification.findFirst({
      where: { userId, status: 'pending' },
      orderBy: { createdAt: 'desc' },
    })
    if (!row) {
      return problem(404, 'No pending verification', 'Request a new code first.', requestId)
    }
    if (row.expiresAt.getTime() < Date.now()) {
      await db.phoneVerification.update({
        where: { id: row.id },
        data: { status: 'expired' },
      })
      return problem(410, 'Code expired', 'Request a new code.', requestId)
    }
    if (row.attempts >= 5) {
      await db.phoneVerification.update({
        where: { id: row.id },
        data: { status: 'failed' },
      })
      return problem(429, 'Too many attempts', 'Too many failed attempts. Request a new code.', requestId)
    }

    if (row.code !== codeStr) {
      await db.phoneVerification.update({
        where: { id: row.id },
        data: { attempts: { increment: 1 } },
      })
      return problem(400, 'Invalid code', 'The code is incorrect.', requestId)
    }

    await db.$transaction(async (tx) => {
      await tx.phoneVerification.update({
        where: { id: row.id },
        data: { status: 'verified', verifiedAt: new Date() },
      })
      // Mark any other pending verifications for this user as expired.
      await tx.phoneVerification.updateMany({
        where: { userId, status: 'pending', id: { not: row.id } },
        data: { status: 'expired' },
      })
    })

    await auditLog({
      action: 'user.phone_verified',
      entityType: 'User',
      entityId: userId,
      actorId: userId,
      ip,
      userAgent,
      outcome: 'success',
      after: { phone: row.phone },
    })

    return NextResponse.json({ ok: true, phone: row.phone })
  } catch (err) {
    console.error('[POST /api/auth/verify-phone]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
