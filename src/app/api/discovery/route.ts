import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUser, distanceKm, loadVerifications } from '@/lib/domain'
import type { Profile } from '@/lib/types'

export const dynamic = 'force-dynamic'

// Deterministic pseudo-random for stable AI scores
function seeded(seed: number) {
  const x = Math.sin(seed) * 10000
  return x - Math.floor(x)
}

export async function GET(req: Request) {
  const me = await getCurrentUser()
  const url = new URL(req.url)
  const filter = url.searchParams.get('filter') || 'nearby' // nearby | verified | ai | all
  const q = url.searchParams.get('q')?.toLowerCase()

  const profiles = await db.profile.findMany({
    where: {
      active: true,
      ownerId: { not: me.id },
      ...(q
        ? {
            OR: [
              { tagline: { contains: q } },
              { description: { contains: q } },
              { city: { contains: q } },
              { owner: { name: { contains: q } } },
            ],
          }
        : {}),
    },
    include: { owner: true },
  })

  const myInterests = new Set(JSON.parse(me.interests || '[]') as string[])

  const enriched: Profile[] = await Promise.all(
    profiles.map(async (p, idx) => {
      const dist = distanceKm(me.lat!, me.lng!, p.lat, p.lng)
      const verifs = await loadVerifications(p.ownerId)
      const verifiedCount = verifs.filter((v) => v.status === 'verified').length
      const ownerInterests = new Set(JSON.parse(p.owner.interests || '[]') as string[])
      const shared = [...myInterests].filter((i) => ownerInterests.has(i))

      // AI score: proximity (heavy), verification, rating, response, shared interests, activity
      const proximityScore = Math.max(0, 100 - dist * 8)
      const verificationScore = (verifiedCount / 6) * 100
      const ratingScore = (p.ratingAvg / 5) * 100
      const responseScore = p.responseRate * 100
      const interestScore = Math.min(100, shared.length * 22)
      const activityScore = 60 + seeded(idx + p.ownerId.length) * 40

      const aiScore =
        proximityScore * 0.32 +
        verificationScore * 0.2 +
        ratingScore * 0.18 +
        interestScore * 0.12 +
        responseScore * 0.1 +
        activityScore * 0.08

      const reasons: string[] = []
      if (dist < 2) reasons.push('Very close by')
      else if (dist < 8) reasons.push('Nearby this week')
      if (verifiedCount >= 5) reasons.push('Highly verified')
      if (p.ratingAvg >= 4.6) reasons.push('Top-rated this month')
      if (shared.length) reasons.push(`${shared.length} shared interest${shared.length > 1 ? 's' : ''}: ${shared.slice(0, 2).join(', ')}`)
      if (p.responseRate >= 0.9) reasons.push('Fast responder')
      if (reasons.length === 0) reasons.push('New to your circle')

      return {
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
        aiScore: Math.round(aiScore),
        matchReasons: reasons,
      }
    })
  )

  let sorted = enriched
  if (filter === 'nearby') sorted = enriched.sort((a, b) => a.distanceKm - b.distanceKm)
  else if (filter === 'verified') sorted = enriched.sort((a, b) => b.owner.verifications.filter((v) => v.status === 'verified').length - a.owner.verifications.filter((v) => v.status === 'verified').length)
  else if (filter === 'ai') sorted = enriched.sort((a, b) => b.aiScore - a.aiScore)
  else sorted = enriched.sort((a, b) => b.ratingAvg - a.ratingAvg)

  return NextResponse.json({ profiles: sorted })
}
