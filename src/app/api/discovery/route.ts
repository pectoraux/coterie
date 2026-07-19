import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  requirePermission,
  AuthError,
} from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'
import { distanceKm } from '@/lib/domain'
import { recommendationEngine } from '@/lib/domain-engine/recommendation-engine'
import type { Profile, VerificationBadge as VerificationBadgeType, VerificationCategory } from '@/lib/types'

export const dynamic = 'force-dynamic'

function mapVerification(v: {
  category: string
  status: string
  value: string | null
  provider: string | null
  issuedAt: Date | null
  expiresAt: Date | null
}): VerificationBadgeType {
  return {
    category: v.category as VerificationCategory,
    status: v.status as VerificationBadgeType['status'],
    value: v.value,
    provider: v.provider,
    issuedAt: v.issuedAt ? v.issuedAt.toISOString() : null,
    expiresAt: v.expiresAt ? v.expiresAt.toISOString() : null,
  }
}

/**
 * Build the legacy `Profile` response shape from a Prisma profile row +
 * verifications. `aiScore` and `matchReasons` are injected by the caller.
 */
async function buildProfile(
  p: {
    id: string
    ownerId: string
    tagline: string
    description: string
    city: string
    lat: number
    lng: number
    monthlyPrice: number
    yearlyPrice: number
    maxPartners: number
    activePartners: number
    minDuration: string
    hagglingEnabled: boolean
    exclusivityOpen: boolean
    ratingAvg: number
    ratingCount: number
    responseRate: number
    owner: {
      id: string
      name: string
      handle: string
      avatarUrl: string | null
    }
  },
  meLat: number,
  meLng: number,
  verifs: VerificationBadgeType[],
  aiScore = 0,
  matchReasons: string[] = [],
): Promise<Profile> {
  const dist = distanceKm(meLat, meLng, p.lat, p.lng)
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
    aiScore,
    matchReasons,
  }
}

/** Fallback when the recommendation engine throws — mirrors the legacy logic. */
async function fallbackDiscovery(
  userId: string,
  meLat: number,
  meLng: number,
  q: string | null,
): Promise<Profile[]> {
  const profiles = await db.profile.findMany({
    where: {
      active: true,
      ownerId: { not: userId },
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
  const enriched = await Promise.all(
    profiles.map(async (p) => {
      const vRows = await db.verificationBadge.findMany({
        where: { userId: p.ownerId },
      })
      const verifs = vRows.map(mapVerification)
      return buildProfile(p, meLat, meLng, verifs)
    }),
  )
  return enriched
}

export async function GET(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('discovery.view')
    const url = new URL(req.url)
    const filter = url.searchParams.get('filter') || 'nearby' // nearby | verified | ai | all
    const q = url.searchParams.get('q')?.toLowerCase() || null

    const user = await db.user.findUnique({ where: { id: me.id } })
    if (!user) {
      return NextResponse.json(
        { error: 'User not found', requestId },
        { status: 404 },
      )
    }
    const meLat = user.lat ?? 0
    const meLng = user.lng ?? 0

    let engineItems: Array<{ profileId: string; ownerId: string; score: number; reasons: string[] }> = []
    let useEngine = true
    try {
      const result = await recommendationEngine.recommend(me.id, {
        filter: q ?? undefined,
        limit: 100,
      })
      engineItems = result.items
    } catch (err) {
      console.error('[discovery] recommendationEngine failed; using fallback:', err)
      useEngine = false
    }

    if (!useEngine || engineItems.length === 0) {
      const fallback = await fallbackDiscovery(me.id, meLat, meLng, q)
      let sorted = fallback
      if (filter === 'nearby') sorted = fallback.sort((a, b) => a.distanceKm - b.distanceKm)
      else if (filter === 'verified')
        sorted = fallback.sort(
          (a, b) =>
            b.owner.verifications.filter((v) => v.status === 'verified').length -
            a.owner.verifications.filter((v) => v.status === 'verified').length,
        )
      else if (filter === 'ai') sorted = fallback.sort((a, b) => b.ratingAvg - a.ratingAvg)
      else sorted = fallback.sort((a, b) => b.ratingAvg - a.ratingAvg)
      return NextResponse.json({ profiles: sorted })
    }

    // Join engine items to Profile + owner + verifications.
    const profileIds = engineItems.map((i) => i.profileId)
    const profiles = await db.profile.findMany({
      where: { id: { in: profileIds }, active: true, ownerId: { not: me.id } },
      include: { owner: true },
    })
    const profileById = new Map(profiles.map((p) => [p.id, p]))

    const ownerIds = Array.from(new Set(profiles.map((p) => p.ownerId)))
    const verifRows = await db.verificationBadge.findMany({
      where: { userId: { in: ownerIds } },
    })
    const verifsByOwner = new Map<string, VerificationBadgeType[]>()
    for (const v of verifRows) {
      const arr = verifsByOwner.get(v.userId) ?? []
      arr.push(mapVerification(v))
      verifsByOwner.set(v.userId, arr)
    }

    const enriched: Profile[] = []
    for (const item of engineItems) {
      const p = profileById.get(item.profileId)
      if (!p) continue
      const verifs = verifsByOwner.get(p.ownerId) ?? []

      // Optional free-text filter on tagline/city/owner name.
      if (q) {
        const hay = `${p.tagline} ${p.description} ${p.city} ${p.owner.name}`.toLowerCase()
        if (!hay.includes(q)) continue
      }

      const profile = await buildProfile(
        p,
        meLat,
        meLng,
        verifs,
        Math.round(item.score),
        item.reasons,
      )
      enriched.push(profile)
    }

    let sorted = enriched
    if (filter === 'nearby') sorted = enriched.sort((a, b) => a.distanceKm - b.distanceKm)
    else if (filter === 'verified')
      sorted = enriched.sort(
        (a, b) =>
          b.owner.verifications.filter((v) => v.status === 'verified').length -
          a.owner.verifications.filter((v) => v.status === 'verified').length,
      )
    else if (filter === 'ai') sorted = enriched.sort((a, b) => b.aiScore - a.aiScore)
    else sorted = enriched.sort((a, b) => b.ratingAvg - a.ratingAvg)

    return NextResponse.json({ profiles: sorted })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/discovery]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
