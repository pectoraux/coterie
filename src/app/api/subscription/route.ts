/**
 * /api/subscription — current user's subscription.
 *
 * GET  — return the user's current subscription + plan (defaults to free).
 * POST — subscribe / upgrade / downgrade to a plan.
 *
 * Auth: requires a signed-in user.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requireUser, AuthError } from '@/lib/auth/session'
import {
  getCurrentPlan,
  subscribe,
  cancel,
  upgrade,
  downgrade,
  getPlanById,
  listPlans,
} from '@/lib/revenue'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const { subscription, plan } = await getCurrentPlan(me.id)
    return NextResponse.json({ requestId, subscription, plan })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Internal error', requestId },
      { status },
    )
  }
}

interface PostBody {
  action?: 'subscribe' | 'upgrade' | 'downgrade' | 'cancel'
  planId?: string
  period?: 'monthly' | 'yearly'
}

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const body = (await req.json().catch(() => ({}))) as PostBody
    const action = body.action ?? 'subscribe'

    if (action === 'cancel') {
      const updated = await cancel(me.id)
      return NextResponse.json({ requestId, subscription: updated })
    }

    if (!body.planId) {
      return NextResponse.json(
        { error: 'planId is required.', requestId },
        { status: 400 },
      )
    }
    const plan = await getPlanById(body.planId)
    if (!plan) {
      return NextResponse.json(
        { error: 'Plan not found.', requestId },
        { status: 404 },
      )
    }
    const period = body.period === 'yearly' ? 'yearly' : 'monthly'

    let subscription
    if (action === 'subscribe') {
      subscription = await subscribe({ userId: me.id, planId: plan.id, period })
    } else if (action === 'upgrade') {
      subscription = await upgrade(me.id, plan.id)
    } else if (action === 'downgrade') {
      subscription = await downgrade(me.id, plan.id)
    } else {
      return NextResponse.json(
        { error: `Unknown action: ${action}`, requestId },
        { status: 400 },
      )
    }

    // Attach the updated plans list so the UI can re-render pricing.
    const plans = await listPlans()
    return NextResponse.json({ requestId, subscription, plans })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    const msg = e instanceof Error ? e.message : 'Operation failed'
    console.error('[POST /api/subscription]', e)
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}
