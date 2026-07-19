import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  hashPassword,
  randomBytes,
  newRequestId,
  safeEqual,
} from '@/lib/crypto'
import { auditLog } from '@/lib/audit'
import { notify } from '@/lib/notifications'
import { walletService } from '@/lib/payment/wallet-service'
import { rateLimit } from '@/lib/redis/rate-limiter'
import { sendEmail, appBaseUrl } from '@/lib/email'
import { getSMSProvider, isValidE164 } from '@/lib/sms'

export const dynamic = 'force-dynamic'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function problem(
  status: number,
  title: string,
  detail: string,
  requestId: string,
  extra?: Record<string, unknown>,
) {
  return NextResponse.json(
    { type: 'about:blank', title, status, detail, requestId, ...(extra ?? {}) },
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
 * Generate a 6-digit OTP string.
 */
function genOtp(): string {
  // Use crypto.randomBytes for unbiased randomness (avoids Math.random mod bias).
  const n = randomBytes(4).readUInt32BE(0) % 1_000_000
  return String(n).padStart(6, '0')
}

/**
 * POST /api/auth/register
 *
 * Creates a new user account (role=USER, status=active, isOnboarded=false,
 * emailVerified=null), provisions their tUSD wallet, creates a credentials
 * Account row + default NotificationPreference, then issues a 24h email-
 * verification token + 6-digit OTP. If a phone number is supplied, an SMS
 * OTP is sent for phone verification.
 *
 * Rate limited: 5 registrations per IP per hour.
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  const { ip, userAgent } = clientMeta(req)

  // ── Rate limit: 5 / hour / IP ──────────────────────────────────────────
  if (ip) {
    const rl = await rateLimit(`register:${ip}`, 5, 60 * 60 * 1000)
    if (!rl.allowed) {
      return problem(
        429,
        'Too Many Requests',
        `Too many registrations from this IP. Retry after ${rl.retryAfter}s.`,
        requestId,
        { retryAfter: rl.retryAfter },
      )
    }
  }

  try {
    const body = await req.json().catch(() => ({}))
    const {
      email: rawEmail,
      password,
      name: rawName,
      phone: rawPhone,
    } = body as {
      email?: string
      password?: string
      name?: string
      phone?: string
    }

    const email = (rawEmail || '').trim().toLowerCase()
    const name = (rawName || '').trim()
    const phone = rawPhone ? rawPhone.trim() : undefined

    if (!EMAIL_RE.test(email)) {
      return problem(400, 'Invalid email', 'A valid email is required.', requestId)
    }
    if (!password || password.length < 8) {
      return problem(400, 'Weak password', 'Password must be at least 8 characters.', requestId)
    }
    if (!name || name.length < 2) {
      return problem(400, 'Name required', 'Please provide your name.', requestId)
    }
    if (phone && !isValidE164(phone)) {
      return problem(
        400,
        'Invalid phone',
        'Phone must be E.164 format, e.g. +233244000000.',
        requestId,
      )
    }

    const existing = await db.user.findUnique({ where: { email } })
    if (existing) {
      return problem(409, 'Email already registered', 'Sign in instead.', requestId)
    }

    // Generate a unique handle from the email's local-part.
    const base = email.split('@')[0]?.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'user'
    let handle = base
    let n = 0
    while (await db.user.findUnique({ where: { handle } })) {
      n += 1
      handle = `${base}${n}`
    }

    const passwordHash = await hashPassword(password)
    const walletAddress = '0x' + randomBytes(20).toString('hex')

    // ── Create user + account + notification prefs + verification token ──
    const otp = genOtp()
    const longToken = randomBytes(32).toString('hex')

    const user = await db.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          name,
          handle,
          passwordHash,
          role: 'USER',
          status: 'active',
          isOnboarded: false,
          emailVerified: null,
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
      await tx.notificationPreference.create({
        data: { userId: created.id },
      })
      await tx.emailVerificationToken.create({
        data: {
          email,
          token: longToken,
          code: otp,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      })
      return created
    })

    // Provision wallet OUTSIDE the transaction (external I/O). Falls back to
    // a direct wallet row if the provider is unavailable.
    try {
      await walletService.ensureWallet(user.id, 'tUSD')
    } catch (err) {
      console.warn('[register] walletService.ensureWallet failed:', err)
      await db.wallet.upsert({
        where: { userId_currency: { userId: user.id, currency: 'tUSD' } },
        update: {},
        create: {
          userId: user.id,
          currency: 'tUSD',
          balance: 0,
          lockedBalance: 0,
        },
      })
    }

    // ── Send verification email ──────────────────────────────────────────
    const verifyLink = `${appBaseUrl()}/auth/signin?verify=${longToken}`
    const emailText = `Welcome to Coterie, ${name}!

Verify your email with this 6-digit code:

    ${otp}

Or click the link below:
${verifyLink}

This code expires in 24 hours.`

    await sendEmail({
      to: email,
      subject: 'Verify your Coterie account',
      text: emailText,
      html: `<p>Welcome to Coterie, <strong>${name}</strong>!</p>
<p>Verify your email with this 6-digit code:</p>
<p style="font-size:24px;font-weight:700;letter-spacing:6px">${otp}</p>
<p>Or click <a href="${verifyLink}">this link</a>.</p>
<p style="color:#888">This code expires in 24 hours.</p>`,
    })

    // ── Send phone OTP if a phone was supplied ──────────────────────────
    let phoneVerificationId: string | null = null
    let devPhoneOtp: string | null = null
    if (phone) {
      const provider = getSMSProvider()
      const phoneOtp = genOtp()
      const phoneRow = await db.phoneVerification.create({
        data: {
          userId: user.id,
          phone,
          code: phoneOtp,
          provider: provider.id,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      })
      phoneVerificationId = phoneRow.id
      const smsResult = await provider.sendSms(
        phone,
        `Your Coterie verification code is ${phoneOtp}. It expires in 10 minutes.`,
      )
      if (process.env.NODE_ENV !== 'production' && smsResult.status === 'sent') {
        devPhoneOtp = phoneOtp
      }
    }

    // ── Audit + in-app notification ─────────────────────────────────────
    await auditLog({
      action: 'user.register',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
      ip,
      userAgent,
      outcome: 'success',
      after: { email, hasPhone: !!phone },
    })
    await notify(user.id, {
      type: 'welcome',
      title: 'Welcome to Coterie',
      body: `Hi ${name}! Verify your email to start building exclusive partnerships.`,
      channels: ['in_app'],
    }).catch(() => {
      /* best-effort */
    })

    return NextResponse.json({
      userId: user.id,
      message: 'Check your email to verify your account',
      // Expose the OTP in non-production so the dev onboarding flow can
      // auto-fill it. In prod the user reads it from their inbox.
      devOtp: process.env.NODE_ENV !== 'production' ? otp : undefined,
      devPhoneOtp: process.env.NODE_ENV !== 'production' ? devPhoneOtp : undefined,
      phoneVerificationId,
    })
  } catch (err) {
    console.error('[POST /api/auth/register]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}

// Export for testing / type access.
export const _internal = { genOtp, EMAIL_RE, safeEqual }
