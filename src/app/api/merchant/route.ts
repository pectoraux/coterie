/**
 * GET /api/merchant — current user's merchant account (or null).
 * POST /api/merchant — create a new merchant account.
 *
 * Auth: requires a signed-in user with the `merchant.manage` permission.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import {
  getMerchantForUser,
  createMerchant,
} from '@/lib/merchant/service'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('merchant.manage')
    const merchant = await getMerchantForUser(me.id)
    return NextResponse.json({ requestId, merchant })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Internal error', requestId },
      { status },
    )
  }
}

interface CreateBody {
  businessName?: string
  businessType?: 'individual' | 'llc' | 'corporation' | 'partnership'
  registrationNumber?: string
  taxId?: string
  country?: string
  settlementCurrency?: string
  feeRate?: number
}

const ALLOWED_BUSINESS_TYPES = new Set([
  'individual',
  'llc',
  'corporation',
  'partnership',
])

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('merchant.manage')
    const body = (await req.json().catch(() => ({}))) as CreateBody

    if (!body.businessName || body.businessName.trim().length < 2) {
      return NextResponse.json(
        { error: 'businessName is required (min 2 chars).', requestId },
        { status: 400 },
      )
    }
    if (!body.businessType || !ALLOWED_BUSINESS_TYPES.has(body.businessType)) {
      return NextResponse.json(
        {
          error: `businessType must be one of: ${[...ALLOWED_BUSINESS_TYPES].join(', ')}.`,
          requestId,
        },
        { status: 400 },
      )
    }

    const merchant = await createMerchant({
      userId: me.id,
      businessName: body.businessName.trim(),
      businessType: body.businessType,
      registrationNumber: body.registrationNumber?.trim() || undefined,
      taxId: body.taxId?.trim() || undefined,
      country: body.country?.trim() || undefined,
      settlementCurrency: body.settlementCurrency?.trim() || undefined,
      feeRate: typeof body.feeRate === 'number' ? body.feeRate : undefined,
    })

    return NextResponse.json({ requestId, merchant }, { status: 201 })
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json(
        { error: e.message, requestId },
        { status: e.statusCode },
      )
    }
    const msg = e instanceof Error ? e.message : 'Operation failed'
    const status = msg.includes('already') ? 409 : 500
    console.error('[POST /api/merchant]', e)
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}
