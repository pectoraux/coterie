/**
 * GET /api/merchant/dashboard — merchant dashboard data.
 *
 * Auth: requires the current user to own a merchant account.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import {
  requireMerchantForUser,
  getMerchantDashboard,
} from '@/lib/merchant/service'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('merchant.manage')
    const merchant = await requireMerchantForUser(me.id)
    if (merchant.status === 'suspended') {
      return NextResponse.json(
        { error: 'Merchant account is suspended.', requestId },
        { status: 403 },
      )
    }
    const dashboard = await getMerchantDashboard(merchant.id)
    return NextResponse.json({ requestId, dashboard })
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json(
        { error: e.message, requestId },
        { status: e.statusCode },
      )
    }
    const msg = e instanceof Error ? e.message : 'Internal error'
    const status = msg.includes('No merchant account') || msg.includes('not found')
      ? 404
      : 500
    console.error('[GET /api/merchant/dashboard]', e)
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}
