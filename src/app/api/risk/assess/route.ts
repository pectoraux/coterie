/**
 * POST /api/risk/assess — assess risk for a transaction.
 *
 * Body:
 *   {
 *     userId: string,
 *     amount?: number,
 *     transactionType?: 'deposit' | 'withdrawal' | 'transfer' | 'payment',
 *     ip?: string,
 *     deviceId?: string,
 *   }
 *
 * Auth: requires `admin.risk.view` permission (ADMIN / SUPER_ADMIN) OR
 *       the caller is the user being assessed (so the wallet route can
 *       call this for the current user).
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requireUser, requirePermission, AuthError } from '@/lib/auth/session'
import { riskEngine } from '@/lib/risk/engine'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

interface AssessBody {
  userId?: string
  amount?: number
  transactionType?: 'deposit' | 'withdrawal' | 'transfer' | 'payment'
  ip?: string
  deviceId?: string
}

export async function POST(req: Request) {
  const requestId = newRequestId()

  let me
  try {
    me = await requireUser()
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  const body = (await req.json().catch(() => ({}))) as AssessBody
  if (!body.userId) {
    return NextResponse.json(
      { error: 'userId is required.', requestId },
      { status: 400 },
    )
  }

  // Authorization: the caller may assess their OWN risk OR must have
  // the `admin.risk.view` permission to assess someone else's risk.
  const isSelf = body.userId === me.id
  if (!isSelf) {
    try {
      await requirePermission('admin.risk.view')
    } catch (e) {
      const status = e instanceof AuthError ? e.statusCode : 500
      return NextResponse.json(
        { error: e instanceof Error ? e.message : 'Forbidden', requestId },
        { status },
      )
    }
  }

  try {
    const score = await riskEngine.assess({
      userId: body.userId,
      amount: body.amount,
      transactionType: body.transactionType,
      ip: body.ip,
      deviceId: body.deviceId,
    })

    return NextResponse.json({
      requestId,
      score: {
        score: score.score,
        level: score.level,
        action: score.action,
        computedAt: score.computedAt.toISOString(),
        factors: score.factors,
      },
    })
  } catch (err) {
    console.error('[POST /api/risk/assess]', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Internal error', requestId },
      { status: 500 },
    )
  }
}
