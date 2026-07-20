import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'
import { getCurrentUser } from '@/lib/auth/session'
import { generateSecret, generateQRCode } from '@/lib/auth/mfa'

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

/**
 * POST /api/auth/mfa/setup
 *
 * Generates a new TOTP secret + otpauth:// URL for the authenticated user.
 * The secret is NOT yet persisted — the user must call `/verify` with a code
 * from their authenticator app to confirm enrollment.
 *
 * Auth required.
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const user = await getCurrentUser()
    if (!user) {
      return problem(401, 'Unauthorized', 'Authentication required.', requestId)
    }

    // If the user already has a confirmed MFA device, refuse — they should
    // disable first. (Otherwise we'd silently replace their secret.)
    const existing = await db.mFADevice.findFirst({
      where: { userId: user.id, confirmed: true },
    })
    if (existing) {
      return problem(409, 'MFA already enabled', 'Disable MFA first to re-enroll.', requestId)
    }

    const secret = generateSecret()
    const qrUrl = generateQRCode(secret, user.email)

    await auditLog({
      action: 'user.mfa.setup_started',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
      outcome: 'success',
    })

    return NextResponse.json({
      secret,
      qrUrl,
      // Email to display in the manual entry fallback.
      email: user.email,
      // Issuer for the manual entry fallback.
      issuer: 'Coterie',
    })
  } catch (err) {
    console.error('[POST /api/auth/mfa/setup]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
