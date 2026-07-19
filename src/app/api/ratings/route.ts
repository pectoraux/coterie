import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUserId } from '@/lib/domain'

export const dynamic = 'force-dynamic'

export async function GET() {
  const meId = await getCurrentUserId()
  const [given, received] = await Promise.all([
    db.rating.findMany({
      where: { raterId: meId },
      include: { ratee: true, profile: { include: { owner: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    db.rating.findMany({
      where: { rateeId: meId },
      include: { rater: true, profile: { include: { owner: true } } },
      orderBy: { createdAt: 'desc' },
    }),
  ])

  const map = (r: any) => ({
    id: r.id,
    profileId: r.profileId,
    role: r.role,
    month: r.month,
    average: r.average,
    politeness: r.politeness,
    honesty: r.honesty,
    reliability: r.reliability,
    commitments: r.commitments,
    authenticity: r.authenticity,
    communication: r.communication,
    appointments: r.appointments,
    matching: r.matching,
    comment: r.comment,
    counterparty: {
      id: (r.raterId === meId ? r.ratee : r.rater).id,
      name: (r.raterId === meId ? r.ratee : r.rater).name,
      avatarUrl: (r.raterId === meId ? r.ratee : r.rater).avatarUrl,
    },
    createdAt: r.createdAt.toISOString(),
  })

  return NextResponse.json({ given: given.map(map), received: received.map(map) })
}

// Submit a rating
export async function POST(req: Request) {
  const meId = await getCurrentUserId()
  const body = await req.json()
  const { partnershipId, role, scores, comment } = body

  const partnership = await db.partnership.findUnique({
    where: { id: partnershipId },
    include: { profile: true },
  })
  if (!partnership) return NextResponse.json({ error: 'Partnership not found' }, { status: 404 })

  const rateeId = role === 'subscriber' ? partnership.ownerId : partnership.holderId
  const month = new Date().toISOString().slice(0, 7)

  const values = Object.values(scores).filter((v): v is number => typeof v === 'number')
  const average = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0

  const rating = await db.rating.create({
    data: {
      profileId: partnership.profileId,
      raterId: meId,
      rateeId,
      role,
      month,
      politeness: scores.politeness ?? null,
      honesty: scores.honesty ?? null,
      reliability: scores.reliability ?? null,
      commitments: scores.commitments ?? null,
      authenticity: scores.authenticity ?? null,
      communication: scores.communication ?? null,
      appointments: scores.appointments ?? null,
      matching: scores.matching ?? null,
      average: Math.round(average * 10) / 10,
      comment: comment ?? null,
    },
  })

  await db.partnership.update({
    where: { id: partnershipId },
    data: { ratingGiven: Math.round(average) },
  })

  return NextResponse.json({ rating })
}
