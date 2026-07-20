import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { hashPassword, newRequestId, randomBytes } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'

export const dynamic = 'force-dynamic'

function problem(status: number, title: string, detail: string, requestId: string) {
  return NextResponse.json(
    { type: 'about:blank', title, status, detail, requestId },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const body = await req.json().catch(() => ({}))
    const { email, password, name } = body as {
      email?: string
      password?: string
      name?: string
    }

    const trimmedEmail = (email || '').trim().toLowerCase()
    const trimmedName = (name || '').trim()
    if (!EMAIL_RE.test(trimmedEmail)) {
      return problem(400, 'Invalid email', 'A valid email is required.', requestId)
    }
    if (!password || password.length < 8) {
      return problem(400, 'Weak password', 'Password must be at least 8 characters.', requestId)
    }
    if (!trimmedName || trimmedName.length < 2) {
      return problem(400, 'Name required', 'Please provide your name.', requestId)
    }

    const existing = await db.user.findUnique({ where: { email: trimmedEmail } })
    if (existing) {
      return problem(409, 'Email already registered', 'Sign in instead.', requestId)
    }

    const base = trimmedEmail.split('@')[0]?.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'user'
    let handle = base
    let n = 0
    while (await db.user.findUnique({ where: { handle } })) {
      n += 1
      handle = `${base}${n}`
    }

    const passwordHash = await hashPassword(password)
    const walletAddress = '0x' + randomBytes(20).toString('hex')

    const user = await db.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: trimmedEmail,
          name: trimmedName,
          handle,
          passwordHash,
          role: 'USER',
          status: 'active',
          isOnboarded: false,
          walletAddress,
        },
      })
      await tx.account.create({
        data: {
          userId: created.id,
          provider: 'credentials',
          providerAccountId: created.id,
        },
      })
      await tx.wallet.create({
        data: {
          userId: created.id,
          currency: 'tUSD',
          balance: 0,
          lockedBalance: 0,
        },
      })
      await tx.notificationPreference.create({
        data: { userId: created.id },
      })

      // Email-verification token (6-digit OTP style + a long token).
      const otp = String(Math.floor(100000 + Math.random() * 900000))
      const longToken = randomBytes(32).toString('hex')
      await tx.verificationToken.create({
        data: {
          identifier: trimmedEmail,
          token: longToken,
          expires: new Date(Date.now() + 24 * 60 * 60 * 1000),
          purpose: 'email_verify',
        },
      })
      // Store the OTP in a second row keyed on the same identifier — the
      // verify-email endpoint accepts either the long token OR the 6-digit OTP.
      await tx.verificationToken.create({
        data: {
          identifier: trimmedEmail,
          token: `otp:${otp}`,
          expires: new Date(Date.now() + 60 * 60 * 1000),
          purpose: 'email_verify',
        },
      })

      return { user: created, otp, longToken }
    })

    await auditLog({
      action: 'user.signup',
      entityType: 'User',
      entityId: user.user.id,
      actorId: user.user.id,
      outcome: 'success',
    })

    // "Send" the verification email — in dev log it, in prod the SMTP
    // transport would deliver it. The OTP is the primary user-facing code.
    if (process.env.NODE_ENV !== 'production' || !process.env.SMTP_HOST) {
      console.log('────────── email-verify ──────────')
      console.log(`To:   ${trimmedEmail}`)
      console.log(`OTP:  ${user.otp}`)
      console.log(`Link: ${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/auth/signin?verify=${user.longToken}`)
      console.log('──────────────────────────────────')
    }

    return NextResponse.json({
      userId: user.user.id,
      email: trimmedEmail,
      verifyToken: process.env.NODE_ENV !== 'production' ? user.longToken : undefined,
      // Expose the OTP in non-production so the dev onboarding flow can
      // auto-fill it. In prod the user reads it from their inbox.
      devOtp: process.env.NODE_ENV !== 'production' ? user.otp : undefined,
    })
  } catch (err) {
    console.error('[POST /api/auth/signup]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
