/**
 * GET /api/admin/revenue — revenue dashboard for admins.
 *
 * Returns total revenue, MRR, fees collected (by type), active subscription
 * count, recent revenue events, and a by-plan breakdown.
 *
 * Auth: requires `admin.finance.manage` permission (ADMIN, SUPER_ADMIN, FINANCE).
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { getRevenueDashboard } from '@/lib/revenue'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const requestId = newRequestId()
  try {
    await requirePermission('admin.finance.manage')
    const dashboard = await getRevenueDashboard()
    return NextResponse.json({ requestId, dashboard })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Internal error', requestId },
      { status },
    )
  }
}
