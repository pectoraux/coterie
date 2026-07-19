import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUser, loadVerifications } from '@/lib/domain'

export const dynamic = 'force-dynamic'

export async function GET() {
  const me = await getCurrentUser()
  const verifs = await loadVerifications(me.id)
  const myProfile = await db.profile.findFirst({
    where: { ownerId: me.id },
  })

  return NextResponse.json({
    me: {
      id: me.id,
      name: me.name,
      handle: me.handle,
      email: me.email,
      bio: me.bio,
      avatarUrl: me.avatarUrl,
      location: me.location,
      interests: JSON.parse(me.interests || '[]'),
      twinBalance: me.twinBalance,
      tokenCurrency: me.tokenCurrency,
      walletAddress: me.walletAddress,
      verifications: verifs,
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
}
