import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requirePermission, AuthError } from '@/lib/auth/session'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await requirePermission('admin.audit.view')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const items = await db.partnership.findMany({
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: {
      profile: { select: { id: true, tagline: true } },
      owner: { select: { id: true, name: true, handle: true } },
      holder: { select: { id: true, name: true, handle: true } },
    },
  })

  return NextResponse.json({
    items: items.map((p) => ({
      id: p.id,
      profileId: p.profileId,
      profile: p.profile
        ? { id: p.profile.id, tagline: p.profile.tagline }
        : null,
      ownerId: p.ownerId,
      owner: { id: p.owner.id, name: p.owner.name, handle: p.owner.handle },
      holderId: p.holderId,
      holder: { id: p.holder.id, name: p.holder.name, handle: p.holder.handle },
      state: p.state,
      duration: p.duration,
      slots: p.slots,
      pricePerCycle: p.pricePerCycle,
      active: p.active,
      startDate: p.startDate.toISOString(),
      endDate: p.endDate.toISOString(),
      meetingsThisMonth: p.meetingsThisMonth,
      ratingGiven: p.ratingGiven,
      createdAt: p.createdAt.toISOString(),
    })),
  })
}
