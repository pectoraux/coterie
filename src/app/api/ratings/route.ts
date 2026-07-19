import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  requireUser,
  requirePermission,
  AuthError,
} from '@/lib/auth/session'
import {
  subscriberRatingEngine,
  ownerRatingEngine,
  RatingEngineError,
} from '@/lib/domain-engine/rating-engine'
import { newIdempotencyKey, newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const [given, received] = await Promise.all([
      db.rating.findMany({
        where: { raterId: me.id },
        include: {
          ratee: { select: { id: true, name: true, avatarUrl: true } },
          rater: { select: { id: true, name: true, avatarUrl: true } },
          profile: { include: { owner: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      db.rating.findMany({
        where: { rateeId: me.id },
        include: {
          rater: { select: { id: true, name: true, avatarUrl: true } },
          ratee: { select: { id: true, name: true, avatarUrl: true } },
          profile: { include: { owner: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ])

    const map = (r: (typeof given)[number]) => {
      const counterparty =
        r.raterId === me.id
          ? { id: r.ratee.id, name: r.ratee.name, avatarUrl: r.ratee.avatarUrl }
          : { id: r.rater.id, name: r.rater.name, avatarUrl: r.rater.avatarUrl }
      return {
        id: r.id,
        profileId: r.profileId,
        role: r.role as 'subscriber' | 'owner',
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
        counterparty,
        createdAt: r.createdAt.toISOString(),
      }
    }

    return NextResponse.json({
      given: given.map(map),
      received: received.map(map),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/ratings]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

// Submit a rating.
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('rating.submit')
    const body = await req.json()
    const { partnershipId, role, scores, comment } = body as {
      partnershipId: string
      role: 'subscriber' | 'owner'
      scores: Record<string, number>
      comment?: string
    }

    const idempotencyKey = newIdempotencyKey('rating')

    if (role === 'subscriber') {
      // Owner rates the subscriber.
      const result = await subscriberRatingEngine.submit({
        partnershipId,
        raterId: me.id,
        scores: {
          politeness: Number(scores.politeness),
          honesty: Number(scores.honesty),
          reliability: Number(scores.reliability),
          commitments: Number(scores.commitments),
        },
        comment,
        idempotencyKey,
      })
      // Stamp the partnership's `ratingGiven` for the UI.
      await db.partnership.update({
        where: { id: partnershipId },
        data: { ratingGiven: Math.round(result.average) },
      })
      return NextResponse.json({ rating: result })
    } else if (role === 'owner') {
      // Subscriber rates the owner.
      const result = await ownerRatingEngine.submit({
        partnershipId,
        raterId: me.id,
        scores: {
          authenticity: Number(scores.authenticity),
          communication: Number(scores.communication),
          appointments: Number(scores.appointments),
          matching: Number(scores.matching),
        },
        comment,
        idempotencyKey,
      })
      await db.partnership.update({
        where: { id: partnershipId },
        data: { ratingGiven: Math.round(result.average) },
      })
      return NextResponse.json({ rating: result })
    }
    return NextResponse.json(
      { error: 'Unknown role', requestId },
      { status: 400 },
    )
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    if (err instanceof RatingEngineError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    const msg = err instanceof Error ? err.message : 'Internal error'
    console.error('[POST /api/ratings]', err)
    return NextResponse.json(
      { error: msg, requestId },
      { status: 500 },
    )
  }
}
