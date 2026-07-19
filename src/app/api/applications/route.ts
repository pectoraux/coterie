import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUserId } from '@/lib/domain'

export const dynamic = 'force-dynamic'

export async function GET() {
  const meId = await getCurrentUserId()
  const [outgoing, incoming] = await Promise.all([
    db.application.findMany({
      where: { applicantId: meId },
      include: { profile: { include: { owner: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    db.application.findMany({
      where: { profile: { ownerId: meId } },
      include: { applicant: true, profile: { include: { owner: true } } },
      orderBy: { createdAt: 'desc' },
    }),
  ])

  return NextResponse.json({
    outgoing: outgoing.map((a) => ({
      id: a.id,
      profileId: a.profileId,
      applicantId: a.applicantId,
      duration: a.duration,
      slotsRequested: a.slotsRequested,
      exclusiveAll: a.exclusiveAll,
      offeredPrice: a.offeredPrice,
      message: a.message,
      status: a.status,
      awardedSlots: a.awardedSlots,
      counterPrice: a.counterPrice,
      createdAt: a.createdAt.toISOString(),
      profile: a.profile
        ? {
            id: a.profile.id,
            tagline: a.profile.tagline,
            ownerId: a.profile.ownerId,
            owner: { name: a.profile.owner.name, avatarUrl: a.profile.owner.avatarUrl },
          }
        : null,
    })),
    incoming: incoming.map((a) => ({
      id: a.id,
      profileId: a.profileId,
      applicantId: a.applicantId,
      applicant: {
        id: a.applicant.id,
        name: a.applicant.name,
        handle: a.applicant.handle,
        avatarUrl: a.applicant.avatarUrl,
        ratingAvg: 4.5,
      },
      duration: a.duration,
      slotsRequested: a.slotsRequested,
      exclusiveAll: a.exclusiveAll,
      offeredPrice: a.offeredPrice,
      message: a.message,
      status: a.status,
      awardedSlots: a.awardedSlots,
      counterPrice: a.counterPrice,
      createdAt: a.createdAt.toISOString(),
    })),
  })
}

export async function POST(req: Request) {
  const meId = await getCurrentUserId()
  const body = await req.json()
  const {
    profileId,
    duration = 'monthly',
    slotsRequested = 1,
    exclusiveAll = false,
    offeredPrice = null,
    message = null,
  } = body

  const profile = await db.profile.findUnique({ where: { id: profileId } })
  if (!profile) return NextResponse.json({ error: 'Profile not found' }, { status: 404 })

  const app = await db.application.create({
    data: {
      profileId,
      applicantId: meId,
      duration,
      slotsRequested,
      exclusiveAll,
      offeredPrice,
      message,
      status: 'pending',
    },
  })
  return NextResponse.json({ application: app })
}

// Decide on an incoming application (accept / reject / counter)
export async function PATCH(req: Request) {
  const meId = await getCurrentUserId()
  const body = await req.json()
  const { id, action, awardedSlots, counterPrice } = body // action: accept | reject | counter

  const app = await db.application.findUnique({
    where: { id },
    include: { profile: true },
  })
  if (!app) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (app.profile.ownerId !== meId)
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })

  let status = app.status
  if (action === 'accept') {
    status = 'accepted'
    const price = app.offeredPrice ?? (app.duration === 'monthly' ? app.profile.monthlyPrice : app.profile.yearlyPrice)
    const slots = awardedSlots ?? app.slotsRequested
    const start = new Date()
    const end = new Date(start.getTime() + (app.duration === 'monthly' ? 30 : 365) * 86400000)
    await db.partnership.create({
      data: {
        profileId: app.profileId,
        ownerId: meId,
        holderId: app.applicantId,
        duration: app.duration,
        slots,
        pricePaid: price * slots,
        startDate: start,
        endDate: end,
        active: true,
        meetingsThisMonth: 0,
      },
    })
    await db.profile.update({
      where: { id: app.profileId },
      data: { activePartners: { increment: slots } },
    })
  } else if (action === 'reject') {
    status = 'rejected'
  } else if (action === 'counter') {
    status = 'countered'
  }

  const updated = await db.application.update({
    where: { id },
    data: { status, awardedSlots: awardedSlots ?? null, counterPrice: counterPrice ?? null },
  })
  return NextResponse.json({ application: updated })
}
