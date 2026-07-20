import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  requireUser,
  requirePermission,
  AuthError,
} from '@/lib/auth/session'
import {
  advanceSwap,
  NotFoundError,
} from '@/lib/domain-engine/state-machines'
import { eventBus } from '@/lib/events/bus'
import { newIdempotencyKey, newCorrelationId, newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'

export const dynamic = 'force-dynamic'

/** Map new Swap.state → legacy Swap.status the UI expects. */
function stateToStatus(state: string): 'pending' | 'accepted' | 'rejected' {
  switch (state) {
    case 'accepted':
    case 'effective':
      return 'accepted'
    case 'rejected':
    case 'expired':
    case 'cancelled':
      return 'rejected'
    default:
      return 'pending'
  }
}

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const swaps = await db.swap.findMany({
      where: { OR: [{ requesterId: me.id }, { offererId: me.id }] },
      include: {
        requester: { select: { id: true, name: true, avatarUrl: true } },
        offerer: { select: { id: true, name: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'desc' },
    })
    return NextResponse.json({
      swaps: swaps.map((s) => ({
        id: s.id,
        market: s.market as 'subscriber' | 'owner',
        mode: s.mode as 'temporary' | 'permanent',
        requesterId: s.requesterId,
        requester: {
          id: s.requester.id,
          name: s.requester.name,
          avatarUrl: s.requester.avatarUrl,
        },
        offererId: s.offererId,
        offerer: {
          id: s.offerer.id,
          name: s.offerer.name,
          avatarUrl: s.offerer.avatarUrl,
        },
        requestProfileId: s.requestProfileId,
        offerProfileId: s.offerProfileId,
        status: stateToStatus(s.state),
        effectiveAt: s.effectiveAt ? s.effectiveAt.toISOString() : null,
        createdAt: s.createdAt.toISOString(),
        isMine: s.requesterId === me.id,
      })),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/swaps]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('swap.create')
    const body = await req.json()
    const { market, mode, offererId, requestProfileId, offerProfileId } =
      body as {
        market: 'subscriber' | 'owner'
        mode: 'temporary' | 'permanent'
        offererId: string
        requestProfileId?: string
        offerProfileId?: string
      }

    const idempotencyKey = newIdempotencyKey('swap')
    const correlationId = newCorrelationId()

    const swap = await db.swap.create({
      data: {
        market,
        mode,
        requesterId: me.id,
        offererId,
        requestProfileId: requestProfileId || null,
        offerProfileId: offerProfileId || null,
        state: 'pending',
        effectiveAt: new Date(Date.now() + 30 * 86400000),
        idempotencyKey,
      },
    })

    await db.$transaction(async (tx) => {
      await eventBus.append(tx, {
        eventType: 'SwapRequested',
        aggregateType: 'Swap',
        aggregateId: swap.id,
        actorId: me.id,
        partnershipId: null,
        payload: {
          swapId: swap.id,
          market,
          mode,
          requesterId: me.id,
          offererId,
          requestProfileId: requestProfileId ?? null,
          offerProfileId: offerProfileId ?? null,
        },
        metadata: { correlationId, idempotencyKey },
      })
    })

    await auditLog({
      action: 'swap.create',
      entityType: 'Swap',
      entityId: swap.id,
      actorId: me.id,
      requestId,
      correlationId,
      after: { market, mode, offererId, requestProfileId, offerProfileId },
    })

    return NextResponse.json({ swap })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[POST /api/swaps]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

export async function PATCH(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('swap.review')
    const body = await req.json()
    const { id, action } = body as { id: string; action: 'accept' | 'reject' }

    const swap = await db.swap.findUnique({ where: { id } })
    if (!swap) {
      return NextResponse.json(
        { error: 'Not found', requestId },
        { status: 404 },
      )
    }
    if (swap.offererId !== me.id) {
      return NextResponse.json(
        { error: 'Not authorized', requestId },
        { status: 403 },
      )
    }

    const correlationId = newCorrelationId()
    const event = action === 'accept' ? 'accept' : 'reject'
    const updated = await advanceSwap(null, id, event, {
      actorId: me.id,
      correlationId,
      effectiveAt: action === 'accept' ? swap.effectiveAt ?? undefined : undefined,
    })

    await auditLog({
      action: `swap.${action}`,
      entityType: 'Swap',
      entityId: id,
      actorId: me.id,
      requestId,
      correlationId,
      after: { state: updated.state },
    })

    return NextResponse.json({
      swap: {
        id: updated.id,
        state: updated.state,
        status: stateToStatus(updated.state),
      },
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    if (err instanceof NotFoundError) {
      return NextResponse.json(
        { error: 'Not found', requestId },
        { status: 404 },
      )
    }
    console.error('[PATCH /api/swaps]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
