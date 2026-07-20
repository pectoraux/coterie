import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, AuthError } from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'
import { distanceKm } from '@/lib/domain'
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

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const { id } = await params
    const p = await db.profile.findUnique({
      where: { id },
      include: { owner: true },
    })
    if (!p) {
      return NextResponse.json(
        { error: 'Not found', requestId },
        { status: 404 },
      )
    }

    const user = await db.user.findUnique({ where: { id: me.id } })
    const meLat = user?.lat ?? 0
    const meLng = user?.lng ?? 0
    const dist = distanceKm(meLat, meLng, p.lat, p.lng)

    const verifRows = await db.verificationBadge.findMany({
      where: { userId: p.ownerId },
    })
    const verifs = verifRows.map(mapVerification)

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
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/profiles/[id]]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
