import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { hashPassword, newRequestId, randomBytes } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'

export const dynamic = 'force-dynamic'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function problem(status: number, title: string, detail: string, requestId: string) {
  return NextResponse.json(
    { type: 'about:blank', title, status, detail, requestId },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

/**
 * POST /api/auth/waitlist
 *
 * Adds a user to the waitlist. Does NOT create a User account — the admin
 * must approve the waitlist entry before the user can sign in.
 *
 * Body: { email, password, name }
 */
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

    // Check if email is already on the waitlist
    const existingWaitlist = await db.waitlist.findUnique({ where: { email: trimmedEmail } })
    if (existingWaitlist) {
      if (existingWaitlist.status === 'pending') {
        return NextResponse.json({
          ok: true,
          message: "You're already on the waitlist! We'll notify you when your account is approved.",
          status: 'pending',
        })
      }
      if (existingWaitlist.status === 'approved') {
        return problem(409, 'Already approved', 'Your account has been approved — you can sign in now.', requestId)
      }
      if (existingWaitlist.status === 'rejected') {
        return problem(403, 'Application rejected', 'Your waitlist application was not approved.', requestId)
      }
    }

    // Check if a User account already exists with this email
    const existingUser = await db.user.findUnique({ where: { email: trimmedEmail } })
    if (existingUser) {
      return problem(409, 'Email already registered', 'Sign in instead.', requestId)
    }

    // Generate handle from email
    const base = trimmedEmail.split('@')[0]?.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'user'
    let handle = base
    let n = 0
    while (await db.waitlist.findUnique({ where: { handle } })) {
      n += 1
      handle = `${base}${n}`
    }

    const passwordHash = await hashPassword(password)
    const walletAddress = '0x' + randomBytes(20).toString('hex')

    await db.waitlist.create({
      data: {
        email: trimmedEmail,
        name: trimmedName,
        passwordHash,
        handle,
        walletAddress,
        status: 'pending',
      },
    })

    await auditLog({
      action: 'waitlist.join',
      entityType: 'Waitlist',
      entityId: trimmedEmail,
      actorId: null,
      outcome: 'success',
      reason: `Email ${trimmedEmail} joined the waitlist`,
    })

    return NextResponse.json({
      ok: true,
      message: "You're on the waitlist! We'll review your application and notify you when your account is ready.",
      status: 'pending',
    })
  } catch (err) {
    console.error('[POST /api/auth/waitlist]', err)
    return problem(500, 'Internal error', 'Something went wrong. Please try again.', requestId)
  }
}
