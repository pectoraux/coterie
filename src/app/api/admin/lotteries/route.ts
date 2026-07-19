import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { auditLog } from '@/lib/audit'
import { eventBus } from '@/lib/events/bus'
import type { PrismaTransaction } from '@/lib/events/bus'

export const dynamic = 'force-dynamic'

function weightedRandomWinner(tickets: { userId: string; quantity: number }[]): string | null {
  if (tickets.length === 0) return null
  const total = tickets.reduce((sum, t) => sum + Math.max(0, t.quantity), 0)
  if (total <= 0) return tickets[0].userId
  let pick = Math.random() * total
  for (const t of tickets) {
    pick -= Math.max(0, t.quantity)
    if (pick <= 0) return t.userId
  }
  return tickets[tickets.length - 1].userId
}

export async function POST(req: Request) {
  let actor
  try {
    actor = await requirePermission('lottery.draw')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const body = await req.json().catch(() => ({}))
  const { id } = body as { id?: string }
  if (!id) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 })
  }

  try {
    const result = await db.$transaction(async (tx: PrismaTransaction) => {
      const lottery = await tx.lottery.findUnique({
        where: { id },
        include: { tickets: true, targetProfile: true },
      })
      if (!lottery) throw new AuthError(404, 'Lottery not found.')
      if (lottery.state === 'completed') {
        throw new AuthError(409, 'Lottery is already completed.')
      }
      if (lottery.ticketsSold <= 0 || lottery.tickets.length === 0) {
        throw new AuthError(400, 'Cannot draw a lottery with no tickets sold.')
      }

      // Pick a weighted-random winner.
      const winnerId = weightedRandomWinner(
        lottery.tickets.map((t) => ({ userId: t.userId, quantity: t.quantity })),
      )
      if (!winnerId) throw new AuthError(500, 'Failed to pick a winner.')

      // Move lottery to drawing then completed.
      const updated = await tx.lottery.update({
        where: { id },
        data: {
          state: 'completed',
          winnerId,
        },
      })

      // Create the winner's partnership (targetSlots × monthly/yearly cycles).
      // The target profile may be null for general-platform lotteries.
      let partnershipId: string | null = null
      let cycleId: string | null = null
      if (lottery.targetProfile) {
        const owner = lottery.targetProfile.ownerId
        const duration = lottery.targetDuration || 'monthly'
        const pricePerCycle = 0
        const startDate = new Date()
        const months = duration === 'yearly' ? 12 : 1
        const endDate = new Date(startDate)
        endDate.setMonth(endDate.getMonth() + months)
        const partnership = await tx.partnership.create({
          data: {
            profileId: lottery.targetProfile.id,
            ownerId: owner,
            holderId: winnerId,
            state: 'active',
            duration,
            slots: Math.max(1, lottery.targetSlots),
            pricePerCycle,
            startDate,
            endDate,
            active: true,
          },
        })
        partnershipId = partnership.id

        // Create the first monthly cycle via the subscription engine
        // (deferred import to keep this route decoupled).
        try {
          const { subscriptionEngine } = await import('@/lib/domain-engine/subscription-engine')
          const cycle = await subscriptionEngine.createFirstCycle(tx, {
            id: partnership.id,
            startDate: partnership.startDate,
            duration: partnership.duration,
            pricePerCycle: partnership.pricePerCycle,
          })
          cycleId = cycle.cycleId
        } catch {
          // Subscription engine failure is non-fatal — the partnership still
          // exists; admin can retry cycle creation later.
        }
      }

      await auditLog({
        action: 'lottery.draw',
        entityType: 'Lottery',
        entityId: id,
        actorId: actor.id,
        before: { state: lottery.state, ticketsSold: lottery.ticketsSold },
        after: { state: 'completed', winnerId, partnershipId, cycleId },
        tx,
      })

      await eventBus.append(tx, {
        eventType: 'LotteryCompleted',
        aggregateType: 'Lottery',
        aggregateId: id,
        actorId: actor.id,
        payload: {
          winnerId,
          partnershipId,
          targetProfileId: lottery.targetProfileId,
          targetSlots: lottery.targetSlots,
          targetDuration: lottery.targetDuration,
        },
      })

      return { lottery: updated, winnerId, partnershipId, cycleId }
    })

    return NextResponse.json(result)
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Operation failed' },
      { status },
    )
  }
}
