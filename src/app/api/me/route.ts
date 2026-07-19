import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, AuthError } from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'
import type { VerificationBadge as VerificationBadgeType, VerificationCategory } from '@/lib/types'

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

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const [user, verifs, myProfile] = await Promise.all([
      db.user.findUnique({ where: { id: me.id } }),
      db.verificationBadge.findMany({ where: { userId: me.id } }),
      db.profile.findFirst({ where: { ownerId: me.id } }),
    ])
    if (!user) {
      return NextResponse.json(
        { error: 'User not found', requestId },
        { status: 404 },
      )
    }

    return NextResponse.json({
      me: {
        id: user.id,
        name: user.name,
        handle: user.handle,
        email: user.email,
        role: user.role,
        status: user.status,
        bio: user.bio,
        avatarUrl: user.avatarUrl,
        coverUrl: user.coverUrl,
        location: user.location,
        lat: user.lat,
        lng: user.lng,
        interests: JSON.parse(user.interests || '[]'),
        twinBalance: user.twinBalance,
        tokenCurrency: user.tokenCurrency,
        walletAddress: user.walletAddress,
        isOnboarded: user.isOnboarded,
        emailVerified: user.emailVerified ? user.emailVerified.toISOString() : null,
        mfaEnabled: user.mfaEnabled,
        verifications: verifs.map(mapVerification),
        profileId: myProfile?.id || null,
        profile: myProfile
          ? {
              id: myProfile.id,
              tagline: myProfile.tagline,
              monthlyPrice: myProfile.monthlyPrice,
              yearlyPrice: myProfile.yearlyPrice,
              maxPartners: myProfile.maxPartners,
              activePartners: myProfile.activePartners,
              hagglingEnabled: myProfile.hagglingEnabled,
              exclusivityOpen: myProfile.exclusivityOpen,
              minDuration: myProfile.minDuration,
              ratingAvg: myProfile.ratingAvg,
              ratingCount: myProfile.ratingCount,
              responseRate: myProfile.responseRate,
            }
          : null,
      },
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/me]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
