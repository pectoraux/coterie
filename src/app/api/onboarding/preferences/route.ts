import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, AuthError } from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'

export const dynamic = 'force-dynamic'

function problem(status: number, title: string, detail: string, requestId: string) {
  return NextResponse.json(
    { type: 'about:blank', title, status, detail, requestId },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

/**
 * Step 5 of onboarding: update the user's owner-Profile prices/limits.
 * Subscriber-only users (no Profile row) get a 200 with `skipped: true`.
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const body = await req.json().catch(() => ({}))
    const {
      monthlyPrice,
      yearlyPrice,
      maxPartners,
      minDuration,
      hagglingEnabled,
      exclusivityOpen,
    } = body as {
      monthlyPrice?: number
      yearlyPrice?: number
      maxPartners?: number
      minDuration?: 'monthly' | 'yearly'
      hagglingEnabled?: boolean
      exclusivityOpen?: boolean
    }

    const profile = await db.profile.findUnique({ where: { ownerId: me.id } })
    if (!profile) {
      return NextResponse.json({ ok: true, skipped: true })
    }

    const monthly =
      typeof monthlyPrice === 'number' && monthlyPrice >= 0 ? monthlyPrice : profile.monthlyPrice
    const yearly =
      typeof yearlyPrice === 'number' && yearlyPrice >= 0 ? yearlyPrice : profile.yearlyPrice
    const max =
      typeof maxPartners === 'number' && maxPartners > 0 ? Math.floor(maxPartners) : profile.maxPartners
    const dur: 'monthly' | 'yearly' = minDuration === 'yearly' ? 'yearly' : 'monthly'

    await db.profile.update({
      where: { id: profile.id },
      data: {
        monthlyPrice: monthly,
        yearlyPrice: yearly,
        maxPartners: max,
        minDuration: dur,
        hagglingEnabled: hagglingEnabled ?? profile.hagglingEnabled,
        exclusivityOpen: exclusivityOpen ?? profile.exclusivityOpen,
      },
    })

    await auditLog({
      action: 'onboarding.preferences',
      entityType: 'Profile',
      entityId: profile.id,
      actorId: me.id,
      after: { monthlyPrice: monthly, yearlyPrice: yearly, maxPartners: max, minDuration: dur },
      outcome: 'success',
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) {
      return problem(err.statusCode, err.message, err.message, requestId)
    }
    console.error('[POST /api/onboarding/preferences]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
