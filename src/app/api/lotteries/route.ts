import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUserId } from '@/lib/domain'

export const dynamic = 'force-dynamic'

export async function GET() {
  const meId = await getCurrentUserId()
  const lotteries = await db.lottery.findMany({
    include: { creator: true, targetProfile: { include: { owner: true } }, tickets: true },
    orderBy: { createdAt: 'desc' },
  })
  return NextResponse.json({
    lotteries: lotteries.map((l) => ({
      id: l.id,
      creatorId: l.creatorId,
      creator: { id: l.creator.id, name: l.creator.name, avatarUrl: l.creator.avatarUrl },
      targetProfileId: l.targetProfileId,
      targetProfile: l.targetProfile
        ? { id: l.targetProfile.id, tagline: l.targetProfile.tagline, owner: { name: l.targetProfile.owner.name, avatarUrl: l.targetProfile.owner.avatarUrl } }
        : null,
      title: l.title,
      description: l.description,
      ticketPrice: l.ticketPrice,
      maxTickets: l.maxTickets,
      ticketsSold: l.ticketsSold,
      targetDuration: l.targetDuration,
      targetSlots: l.targetSlots,
      status: l.status,
      drawAt: l.drawAt.toISOString(),
      winnerId: l.winnerId,
      myTickets: l.tickets.filter((t) => t.userId === meId).reduce((s, t) => s + t.quantity, 0),
      createdAt: l.createdAt.toISOString(),
    })),
  })
}

export async function POST(req: Request) {
  const meId = await getCurrentUserId()
  const body = await req.json()
  const { title, description, ticketPrice, maxTickets, targetDuration, targetSlots, targetProfileId, drawInDays } = body

  const lottery = await db.lottery.create({
    data: {
      creatorId: meId,
      targetProfileId: targetProfileId || null,
      title,
      description,
      ticketPrice,
      maxTickets,
      targetDuration,
      targetSlots,
      status: 'open',
      drawAt: new Date(Date.now() + (drawInDays || 14) * 86400000),
    },
  })
  return NextResponse.json({ lottery })
}

// Buy tickets
export async function PATCH(req: Request) {
  const meId = await getCurrentUserId()
  const body = await req.json()
  const { id, quantity } = body

  const lottery = await db.lottery.findUnique({ where: { id } })
  if (!lottery) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (lottery.status !== 'open') return NextResponse.json({ error: 'Lottery closed' }, { status: 400 })

  await db.lotteryTicket.create({
    data: { lotteryId: id, userId: meId, quantity },
  })
  await db.lottery.update({
    where: { id },
    data: { ticketsSold: { increment: quantity } },
  })
  return NextResponse.json({ ok: true })
}
