/**
 * GET /api/admin/merchant — admin: list all merchants with status.
 * PATCH /api/admin/merchant — admin: approve/reject/suspend/reactivate a merchant.
 *
 * Body for PATCH:
 *   { merchantId: string, action: 'approve' | 'reject' | 'suspend' | 'reactivate', reason?: string }
 *
 * Auth: requires `admin.merchant.manage` permission (ADMIN / SUPER_ADMIN).
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import {
  adminListMerchants,
  adminUpdateMerchantStatus,
} from '@/lib/merchant/service'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const requestId = newRequestId()
  try {
    await requirePermission('admin.merchant.manage')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  const url = new URL(req.url)
  const statusFilter = url.searchParams.get('status') || undefined
  const limit = parseInt(url.searchParams.get('limit') || '50', 10) || 50

  const merchants = await adminListMerchants({
    status: statusFilter,
    limit,
  })
  return NextResponse.json({ requestId, merchants })
}

interface PatchBody {
  merchantId?: string
  action?: 'approve' | 'reject' | 'suspend' | 'reactivate'
  reason?: string
}

export async function PATCH(req: Request) {
  const requestId = newRequestId()
  let actor
  try {
    actor = await requirePermission('admin.merchant.manage')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  const body = (await req.json().catch(() => ({}))) as PatchBody
  if (!body.merchantId || !body.action) {
    return NextResponse.json(
      { error: 'merchantId and action are required.', requestId },
      { status: 400 },
    )
  }
  const validActions = new Set(['approve', 'reject', 'suspend', 'reactivate'])
  if (!validActions.has(body.action)) {
    return NextResponse.json(
      {
        error: `action must be one of: ${[...validActions].join(', ')}.`,
        requestId,
      },
      { status: 400 },
    )
  }

  try {
    const merchant = await adminUpdateMerchantStatus({
      merchantId: body.merchantId,
      action: body.action,
      actorId: actor.id,
      reason: body.reason,
    })
    return NextResponse.json({ requestId, merchant })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Operation failed'
    const status = msg.includes('not found') ? 404 : 500
    console.error('[PATCH /api/admin/merchant]', e)
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}
