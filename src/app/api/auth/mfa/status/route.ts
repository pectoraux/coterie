import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { newRequestId } from '@/lib/crypto'
import { getCurrentUser } from '@/lib/auth/session'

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
 * GET /api/auth/mfa/status
 *
 * Returns the authenticated user's MFA enrollment state.
 *
 * Auth required.
 */
export async function GET() {
  const requestId = newRequestId()
  try {
    const user = await getCurrentUser()
    if (!user) {
      return problem(401, 'Unauthorized', 'Authentication required.', requestId)
    }
    const device = await db.mFADevice.findFirst({
      where: { userId: user.id, confirmed: true },
    })
    const backupCodeCount = await db.mFABackupCode.count({
      where: { userId: user.id, usedAt: null },
    })
    return NextResponse.json({
      enabled: !!device,
      deviceName: device?.name ?? null,
      backupCodesRemaining: backupCodeCount,
      lastUsedAt: device?.lastUsedAt ?? null,
    })
  } catch (err) {
    console.error('[GET /api/auth/mfa/status]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
