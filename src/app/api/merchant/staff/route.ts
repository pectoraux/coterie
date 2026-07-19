/**
 * GET /api/merchant/staff — list the merchant's staff members.
 * POST /api/merchant/staff — invite a staff member.
 *
 * Body:
 *   { identifier: string (email or handle), role?: 'admin' | 'staff' | 'viewer' }
 *
 * Auth: requires the current user to own a merchant account.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import {
  requireMerchantForUser,
  listMerchantStaff,
  inviteStaff,
  findUserByEmailOrHandle,
} from '@/lib/merchant/service'
import { db } from '@/lib/db'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('merchant.manage')
    const merchant = await requireMerchantForUser(me.id)
    const staff = await listMerchantStaff(merchant.id)
    // Augment with user display info.
    const userIds = staff.map((s) => s.userId)
    const users = await db.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true, email: true, handle: true, avatarUrl: true },
    })
    const userMap = new Map(users.map((u) => [u.id, u]))
    return NextResponse.json({
      requestId,
      staff: staff.map((s) => ({
        ...s,
        user: userMap.get(s.userId) ?? null,
      })),
    })
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json(
        { error: e.message, requestId },
        { status: e.statusCode },
      )
    }
    const msg = e instanceof Error ? e.message : 'Internal error'
    const status = msg.includes('No merchant account') ? 404 : 500
    console.error('[GET /api/merchant/staff]', e)
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}

interface InviteBody {
  identifier?: string
  role?: 'admin' | 'staff' | 'viewer'
}

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('merchant.manage')
    const merchant = await requireMerchantForUser(me.id)

    // Only the owner or an admin can invite staff.
    const myMembership = await db.merchantStaff.findUnique({
      where: { merchantId_userId: { merchantId: merchant.id, userId: me.id } },
      select: { role: true },
    })
    if (!myMembership || !['owner', 'admin'].includes(myMembership.role)) {
      return NextResponse.json(
        { error: 'Only the merchant owner or an admin can invite staff.', requestId },
        { status: 403 },
      )
    }

    const body = (await req.json().catch(() => ({}))) as InviteBody
    if (!body.identifier || body.identifier.trim().length < 2) {
      return NextResponse.json(
        { error: 'identifier (email or handle) is required.', requestId },
        { status: 400 },
      )
    }

    const target = await findUserByEmailOrHandle(body.identifier.trim())
    if (!target) {
      return NextResponse.json(
        { error: 'No Coterie user found with that email or handle.', requestId },
        { status: 404 },
      )
    }
    if (target.id === me.id) {
      return NextResponse.json(
        { error: 'You cannot invite yourself.', requestId },
        { status: 400 },
      )
    }

    const result = await inviteStaff({
      merchantId: merchant.id,
      actorId: me.id,
      userId: target.id,
      role: body.role,
    })

    return NextResponse.json(
      {
        requestId,
        staff: {
          ...result,
          user: { id: target.id, name: target.name, email: target.email },
        },
      },
      { status: 201 },
    )
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json(
        { error: e.message, requestId },
        { status: e.statusCode },
      )
    }
    const msg = e instanceof Error ? e.message : 'Operation failed'
    const status = msg.includes('already') ? 409 : msg.includes('No merchant account') ? 404 : 500
    console.error('[POST /api/merchant/staff]', e)
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}
