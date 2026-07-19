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

  const apps = await db.application.findMany({
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: {
      profile: { select: { id: true, tagline: true, ownerId: true, owner: { select: { id: true, name: true } } } },
      applicant: { select: { id: true, name: true, email: true, handle: true, avatarUrl: true } },
    },
  })

  return NextResponse.json({
    items: apps.map((a) => ({
      id: a.id,
      profileId: a.profileId,
      applicantId: a.applicantId,
      state: a.state,
      duration: a.duration,
      slotsRequested: a.slotsRequested,
      exclusiveAll: a.exclusiveAll,
      offeredPrice: a.offeredPrice,
      awardedSlots: a.awardedSlots,
      createdAt: a.createdAt.toISOString(),
      decidedAt: a.decidedAt ? a.decidedAt.toISOString() : null,
      expiresAt: a.expiresAt ? a.expiresAt.toISOString() : null,
      profile: a.profile
        ? {
            id: a.profile.id,
            tagline: a.profile.tagline,
            ownerId: a.profile.ownerId,
            ownerName: a.profile.owner.name,
          }
        : null,
      applicant: a.applicant,
    })),
  })
}
