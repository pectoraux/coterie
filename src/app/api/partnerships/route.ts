import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUserId } from '@/lib/domain'

export const dynamic = 'force-dynamic'

export async function GET() {
  const meId = await getCurrentUserId()
  const [subscribed, holders] = await Promise.all([
    db.partnership.findMany({
      where: { holderId: meId, active: true },
      include: { profile: true, owner: true, holder: true },
      orderBy: { startDate: 'desc' },
    }),
    db.partnership.findMany({
      where: { ownerId: meId, active: true },
      include: { profile: true, holder: true, owner: true },
      orderBy: { startDate: 'desc' },
    }),
  ])

  const map = (p: any, role: 'subscriber' | 'owner') => ({
    id: p.id,
    profileId: p.profileId,
    profile: {
      id: p.profile.id,
      tagline: p.profile.tagline,
      monthlyPrice: p.profile.monthlyPrice,
      yearlyPrice: p.profile.yearlyPrice,
    },
    ownerId: p.ownerId,
    owner: { id: p.owner.id, name: p.owner.name, handle: p.owner.handle, avatarUrl: p.owner.avatarUrl },
    holderId: p.holderId,
    holder: { id: p.holder.id, name: p.holder.name, handle: p.holder.handle, avatarUrl: p.holder.avatarUrl },
    duration: p.duration,
    slots: p.slots,
    pricePaid: p.pricePaid,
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
}
