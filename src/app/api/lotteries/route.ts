import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  getCurrentUser,
  requirePermission,
  AuthError,
} from '@/lib/auth/session'
import { eventBus } from '@/lib/events/bus'
import { walletService } from '@/lib/payment/wallet-service'
import {
  newIdempotencyKey,
  newCorrelationId,
  newRequestId,
} from '@/lib/crypto'
import { auditLog } from '@/lib/audit'

export const dynamic = 'force-dynamic'

/** Map new Lottery.state → legacy Lottery.status the UI expects. */
function stateToStatus(state: string): 'open' | 'drawing' | 'completed' {
  switch (state) {
    case 'drawing':
      return 'drawing'
    case 'completed':
    case 'cancelled':
      return 'completed'
    default:
      return 'open'
  }
}

export async function GET() {
  const requestId = newRequestId()
  try {
    // Public read — if the user is signed in we use their id for `myTickets`,
    // otherwise we still return the list with myTickets=0.
    const me = await getCurrentUser()
    const meId = me?.id ?? ''
    const lotteries = await db.lottery.findMany({
      include: {
        creator: { select: { id: true, name: true, avatarUrl: true } },
        targetProfile: {
          include: {
            owner: { select: { name: true, avatarUrl: true } },
          },
        },
        tickets: true,
      },
      orderBy: { createdAt: 'desc' },
    })
    return NextResponse.json({
      lotteries: lotteries.map((l) => ({
        id: l.id,
        creatorId: l.creatorId,
        creator: {
          id: l.creator.id,
          name: l.creator.name,
          avatarUrl: l.creator.avatarUrl,
        },
        targetProfileId: l.targetProfileId,
        targetProfile: l.targetProfile
          ? {
              id: l.targetProfile.id,
              tagline: l.targetProfile.tagline,
              owner: {
                name: l.targetProfile.owner.name,
                avatarUrl: l.targetProfile.owner.avatarUrl,
              },
            }
          : null,
        title: l.title,
        description: l.description,
        ticketPrice: l.ticketPrice,
        maxTickets: l.maxTickets,
        ticketsSold: l.ticketsSold,
        targetDuration: l.targetDuration as 'monthly' | 'yearly',
        targetSlots: l.targetSlots,
        status: stateToStatus(l.state),
        drawAt: l.drawAt.toISOString(),
        winnerId: l.winnerId,
        myTickets: meId
          ? l.tickets
              .filter((t) => t.userId === meId)
              .reduce((s, t) => s + t.quantity, 0)
          : 0,
        createdAt: l.createdAt.toISOString(),
      })),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/lotteries]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('lottery.create')
    const body = await req.json()
    const {
      title,
      description,
      ticketPrice,
      maxTickets,
      targetDuration = 'yearly',
      targetSlots = 5,
      targetProfileId,
      drawInDays = 14,
    } = body as {
      title: string
      description: string
      ticketPrice: number
      maxTickets: number
      targetDuration?: string
      targetSlots?: number
      targetProfileId?: string
      drawInDays?: number
    }

    const idempotencyKey = newIdempotencyKey('lottery')
    const correlationId = newCorrelationId()

    const lottery = await db.lottery.create({
      data: {
        creatorId: me.id,
        targetProfileId: targetProfileId || null,
        title,
        description,
        ticketPrice,
        maxTickets,
        targetDuration,
        targetSlots,
        state: 'open',
        drawAt: new Date(Date.now() + drawInDays * 86400000),
        idempotencyKey,
      },
    })

    await db.$transaction(async (tx) => {
      await eventBus.append(tx, {
        eventType: 'LotteryCreated',
        aggregateType: 'Lottery',
        aggregateId: lottery.id,
        actorId: me.id,
        payload: {
          lotteryId: lottery.id,
          creatorId: me.id,
          title,
          ticketPrice,
          maxTickets,
          drawAt: lottery.drawAt.toISOString(),
        },
        metadata: { correlationId, idempotencyKey },
      })
    })

    await auditLog({
      action: 'lottery.create',
      entityType: 'Lottery',
      entityId: lottery.id,
      actorId: me.id,
      requestId,
      correlationId,
      after: { title, ticketPrice, maxTickets, drawInDays },
    })

    return NextResponse.json({ lottery })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[POST /api/lotteries]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

// Buy tickets — debits the buyer's wallet via walletService.transfer to the
// lottery treasury (for the demo we transfer to the lottery creator).
export async function PATCH(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('lottery.buy')
    const body = await req.json()
    const { id, quantity } = body as { id: string; quantity: number }
    if (!quantity || quantity <= 0) {
      return NextResponse.json(
        { error: 'Invalid quantity', requestId },
        { status: 400 },
      )
    }

    const lottery = await db.lottery.findUnique({ where: { id } })
    if (!lottery) {
      return NextResponse.json(
        { error: 'Not found', requestId },
        { status: 404 },
      )
    }
    if (lottery.state !== 'open') {
      return NextResponse.json(
        { error: 'Lottery closed', requestId },
        { status: 400 },
      )
    }

    const correlationId = newCorrelationId()
    const totalCost = lottery.ticketPrice * quantity

    // Pay for tickets: transfer from buyer to lottery creator (treasury proxy).
    // Skip the transfer if the buyer IS the creator (would no-op).
    if (lottery.creatorId !== me.id && totalCost > 0) {
      const idempotencyKey = newIdempotencyKey('lottery_ticket')
      try {
        await walletService.transfer(
          me.id,
          lottery.creatorId,
          totalCost,
          'tUSD',
          'fee', // purpose — escrow/fee-style transfer
          idempotencyKey,
          me.id,
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Payment failed'
        return NextResponse.json(
          { error: msg, requestId },
          { status: 400 },
        )
      }
    }

    // Create the ticket + increment ticketsSold + emit event.
    const ticket = await db.lotteryTicket.create({
      data: { lotteryId: id, userId: me.id, quantity },
    })
    await db.lottery.update({
      where: { id },
      data: { ticketsSold: { increment: quantity } },
    })

    await db.$transaction(async (tx) => {
      await eventBus.append(tx, {
        eventType: 'LotteryTicketPurchased',
        aggregateType: 'Lottery',
        aggregateId: id,
        actorId: me.id,
        payload: {
          lotteryId: id,
          ticketId: ticket.id,
          userId: me.id,
          quantity,
          totalCost,
        },
        metadata: { correlationId },
      })
    })

    await auditLog({
      action: 'lottery.buy',
      entityType: 'Lottery',
      entityId: id,
      actorId: me.id,
      requestId,
      correlationId,
      after: { quantity, totalCost, ticketId: ticket.id },
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[PATCH /api/lotteries]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
