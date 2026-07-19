/**
 * GET /api/identity/status — return the current user's identity
 * verification state + trust score.
 *
 * Auth: requires a signed-in user (`requireUser`).
 *
 * Response:
 *   {
 *     verification: VerificationStatusResult,
 *     trustScore: TrustScoreResult,
 *   }
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requireUser, AuthError } from '@/lib/auth/session'
import { getVerificationStatus, getTrustScore } from '@/lib/identity/service'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const [verification, trustScore] = await Promise.all([
      getVerificationStatus(me.id),
      getTrustScore(me.id),
    ])
    return NextResponse.json({ requestId, verification, trustScore })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/identity/status]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
