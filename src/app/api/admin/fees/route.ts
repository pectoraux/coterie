/**
 * /api/admin/fees — platform fee config.
 *
 * GET   — list every fee config (admin only).
 * PATCH — update a single fee config (admin only).
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { listFeeConfigs, setFeeConfig, type FeeType } from '@/lib/revenue'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

const VALID_FEE_TYPES = new Set<FeeType>([
  'payment',
  'withdrawal',
  'merchant_settlement',
  'subscription',
])

export async function GET() {
  const requestId = newRequestId()
  try {
    await requirePermission('admin.finance.manage')
    const fees = await listFeeConfigs()
    return NextResponse.json({ requestId, fees })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Internal error', requestId },
      { status },
    )
  }
}

interface PatchBody {
  feeType?: FeeType
  ratePct?: number
  flatFee?: number
  minFee?: number
  maxFee?: number | null
  currency?: string
  active?: boolean
}

export async function PATCH(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('admin.finance.manage')
    const body = (await req.json().catch(() => ({}))) as PatchBody
    if (!body.feeType || !VALID_FEE_TYPES.has(body.feeType)) {
      return NextResponse.json(
        {
          error: `feeType must be one of: ${[...VALID_FEE_TYPES].join(', ')}.`,
          requestId,
        },
        { status: 400 },
      )
    }
    if (typeof body.ratePct !== 'number') {
      return NextResponse.json(
        { error: 'ratePct (number) is required.', requestId },
        { status: 400 },
      )
    }
    const updated = await setFeeConfig({
      feeType: body.feeType,
      ratePct: body.ratePct,
      flatFee: body.flatFee,
      minFee: body.minFee,
      maxFee: body.maxFee === undefined ? undefined : body.maxFee,
      currency: body.currency,
      active: body.active,
      actorId: me.id,
    })
    return NextResponse.json({ requestId, fee: updated })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    const msg = e instanceof Error ? e.message : 'Operation failed'
    console.error('[PATCH /api/admin/fees]', e)
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}
