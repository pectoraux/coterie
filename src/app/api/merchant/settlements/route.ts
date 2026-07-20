/**
 * GET /api/merchant/settlements — list the merchant's settlements.
 * POST /api/merchant/settlements — request a settlement for the current period.
 *
 * Auth: requires the current user to own a merchant account.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import {
  requireMerchantForUser,
  listMerchantSettlements,
  requestSettlement,
} from '@/lib/merchant/service'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('merchant.manage')
    const merchant = await requireMerchantForUser(me.id)

    const url = new URL(req.url)
    const status = url.searchParams.get('status') || undefined
    const limit = parseInt(url.searchParams.get('limit') || '50', 10) || 50

    const settlements = await listMerchantSettlements(merchant.id, { status, limit })
    return NextResponse.json({ requestId, settlements })
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json(
        { error: e.message, requestId },
        { status: e.statusCode },
      )
    }
    const msg = e instanceof Error ? e.message : 'Internal error'
    const status = msg.includes('No merchant account') ? 404 : 500
    console.error('[GET /api/merchant/settlements]', e)
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}

export async function POST() {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('merchant.manage')
    const merchant = await requireMerchantForUser(me.id)

    const settlement = await requestSettlement(merchant.id, me.id)
    return NextResponse.json({ requestId, settlement }, { status: 201 })
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json(
        { error: e.message, requestId },
        { status: e.statusCode },
      )
    }
    const msg = e instanceof Error ? e.message : 'Operation failed'
    const status = msg.includes('No merchant account') || msg.includes('not found')
      ? 404
      : msg.includes('already') || msg.includes('No completed sales')
        ? 409
        : 500
    console.error('[POST /api/merchant/settlements]', e)
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}
