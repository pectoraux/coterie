import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUser, distanceKm, loadVerifications } from '@/lib/domain'
import type { Profile } from '@/lib/types'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const me = await getCurrentUser()
  const p = await db.profile.findUnique({
    where: { id },
    include: { owner: true },
  })
  if (!p) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const dist = distanceKm(me.lat!, me.lng!, p.lat, p.lng)
  const verifs = await loadVerifications(p.ownerId)

  const profile: Profile = {
    id: p.id,
    ownerId: p.ownerId,
    owner: {
      id: p.owner.id,
      name: p.owner.name,
      handle: p.owner.handle,
      avatarUrl: p.owner.avatarUrl,
      verifications: verifs,
    },
    tagline: p.tagline,
    description: p.description,
    city: p.city,
    lat: p.lat,
    lng: p.lng,
    distanceKm: Math.round(dist * 10) / 10,
    monthlyPrice: p.monthlyPrice,
    yearlyPrice: p.yearlyPrice,
    maxPartners: p.maxPartners,
    activePartners: p.activePartners,
    slotsRemaining: Math.max(0, p.maxPartners - p.activePartners),
    minDuration: p.minDuration as 'monthly' | 'yearly',
    hagglingEnabled: p.hagglingEnabled,
    exclusivityOpen: p.exclusivityOpen,
    ratingAvg: p.ratingAvg,
    ratingCount: p.ratingCount,
    responseRate: p.responseRate,
    aiScore: 0,
    matchReasons: [],
  }
  return NextResponse.json({ profile })
}
