/**
 * GET /api/merchant/api-keys — list the merchant's API keys (masked).
 * POST /api/merchant/api-keys — generate a new API key (returns the full key once).
 *
 * Body for POST:
 *   { label: string, scopes?: string[], expiresAt?: string (ISO) }
 *
 * Auth: requires the current user to own a merchant account.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import {
  requireMerchantForUser,
  listMerchantApiKeys,
  generateMerchantApiKey,
  revokeMerchantApiKey,
} from '@/lib/merchant/service'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('merchant.manage')
    const merchant = await requireMerchantForUser(me.id)
    const keys = await listMerchantApiKeys(merchant.id)
    return NextResponse.json({ requestId, keys })
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json(
        { error: e.message, requestId },
        { status: e.statusCode },
      )
    }
    const msg = e instanceof Error ? e.message : 'Internal error'
    const status = msg.includes('No merchant account') ? 404 : 500
    console.error('[GET /api/merchant/api-keys]', e)
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}

interface GenerateBody {
  label?: string
  scopes?: string[]
  expiresAt?: string
}

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('merchant.manage')
    const merchant = await requireMerchantForUser(me.id)

    const body = (await req.json().catch(() => ({}))) as GenerateBody
    if (!body.label || body.label.trim().length < 2) {
      return NextResponse.json(
        { error: 'label is required (min 2 chars).', requestId },
        { status: 400 },
      )
    }

    const expiresAt = body.expiresAt ? new Date(body.expiresAt) : undefined
    if (expiresAt && isNaN(expiresAt.getTime())) {
      return NextResponse.json(
        { error: 'expiresAt must be a valid ISO date.', requestId },
        { status: 400 },
      )
    }

    const result = await generateMerchantApiKey({
      merchantId: merchant.id,
      actorId: me.id,
      label: body.label.trim(),
      scopes: body.scopes,
      expiresAt,
    })

    return NextResponse.json({ requestId, ...result }, { status: 201 })
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json(
        { error: e.message, requestId },
        { status: e.statusCode },
      )
    }
    const msg = e instanceof Error ? e.message : 'Operation failed'
    const status = msg.includes('No merchant account') ? 404 : 500
    console.error('[POST /api/merchant/api-keys]', e)
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}

/**
 * DELETE /api/merchant/api-keys — revoke an API key.
 * Body: { keyId: string }
 */
export async function DELETE(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('merchant.manage')
    const merchant = await requireMerchantForUser(me.id)
    const body = (await req.json().catch(() => ({}))) as { keyId?: string }
    if (!body.keyId) {
      return NextResponse.json(
        { error: 'keyId is required.', requestId },
        { status: 400 },
      )
    }
    await revokeMerchantApiKey({
      merchantId: merchant.id,
      keyId: body.keyId,
      actorId: me.id,
    })
    return NextResponse.json({ ok: true, requestId })
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json(
        { error: e.message, requestId },
        { status: e.statusCode },
      )
    }
    const msg = e instanceof Error ? e.message : 'Operation failed'
    const status = msg.includes('not found') ? 404 : msg.includes('No merchant account') ? 404 : 500
    console.error('[DELETE /api/merchant/api-keys]', e)
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}
