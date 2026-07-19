/**
 * GET /api/plans — public list of available subscription plans.
 *
 * Returns every active plan, ordered by price ascending. No auth required.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { listPlans } from '@/lib/revenue'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const requestId = newRequestId()
  try {
    const plans = await listPlans()
    return NextResponse.json({ requestId, plans })
  } catch (e) {
    console.error('[GET /api/plans]', e)
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Internal error', requestId },
      { status: 500 },
    )
  }
}
