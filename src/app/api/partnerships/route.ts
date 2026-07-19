import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, AuthError } from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const [subscribed, holders] = await Promise.all([
      db.partnership.findMany({
        where: { holderId: me.id, active: true },
        include: {
          profile: true,
          owner: { select: { id: true, name: true, handle: true, avatarUrl: true } },
          holder: { select: { id: true, name: true, handle: true, avatarUrl: true } },
        },
        orderBy: { startDate: 'desc' },
      }),
      db.partnership.findMany({
        where: { ownerId: me.id, active: true },
        include: {
          profile: true,
          holder: { select: { id: true, name: true, handle: true, avatarUrl: true } },
          owner: { select: { id: true, name: true, handle: true, avatarUrl: true } },
        },
        orderBy: { startDate: 'desc' },
      }),
    ])

    const map = (
      p: typeof subscribed[number],
      role: 'subscriber' | 'owner',
    ) => ({
      id: p.id,
      profileId: p.profileId,
      profile: {
        id: p.profile.id,
        tagline: p.profile.tagline,
        monthlyPrice: p.profile.monthlyPrice,
        yearlyPrice: p.profile.yearlyPrice,
      },
      ownerId: p.ownerId,
      owner: {
        id: p.owner.id,
        name: p.owner.name,
        handle: p.owner.handle,
        avatarUrl: p.owner.avatarUrl,
      },
      holderId: p.holderId,
      holder: {
        id: p.holder.id,
        name: p.holder.name,
        handle: p.holder.handle,
        avatarUrl: p.holder.avatarUrl,
      },
      duration: p.duration,
      slots: p.slots,
      // Map renamed `pricePerCycle` → legacy `pricePaid` for the UI.
      pricePaid: p.pricePerCycle,
      startDate: p.startDate.toISOString(),
      endDate: p.endDate.toISOString(),
      active: p.active,
      meetingsThisMonth: p.meetingsThisMonth,
      ratingGiven: p.ratingGiven,
      role,
    })

    return NextResponse.json({
      subscribed: subscribed.map((p) => map(p, 'subscriber')),
      holders: holders.map((p) => map(p, 'owner')),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/partnerships]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
