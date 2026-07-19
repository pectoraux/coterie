import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUserId } from '@/lib/domain'

export const dynamic = 'force-dynamic'

export async function GET() {
  const meId = await getCurrentUserId()
  const swaps = await db.swap.findMany({
    where: { OR: [{ requesterId: meId }, { offererId: meId }] },
    include: { requester: true, offerer: true },
    orderBy: { createdAt: 'desc' },
  })
  return NextResponse.json({
    swaps: swaps.map((s) => ({
      id: s.id,
      market: s.market,
      mode: s.mode,
      requesterId: s.requesterId,
      requester: { id: s.requester.id, name: s.requester.name, avatarUrl: s.requester.avatarUrl },
      offererId: s.offererId,
      offerer: { id: s.offerer.id, name: s.offerer.name, avatarUrl: s.offerer.avatarUrl },
      requestProfileId: s.requestProfileId,
      offerProfileId: s.offerProfileId,
      status: s.status,
      effectiveAt: s.effectiveAt ? s.effectiveAt.toISOString() : null,
      createdAt: s.createdAt.toISOString(),
      isMine: s.requesterId === meId,
    })),
  })
}

export async function POST(req: Request) {
  const meId = await getCurrentUserId()
  const body = await req.json()
  const { market, mode, offererId, requestProfileId, offerProfileId } = body

  const swap = await db.swap.create({
    data: {
      market,
      mode,
      requesterId: meId,
      offererId,
      requestProfileId: requestProfileId || null,
      offerProfileId: offerProfileId || null,
      status: 'pending',
      effectiveAt: new Date(Date.now() + 30 * 86400000),
    },
  })
  return NextResponse.json({ swap })
}

export async function PATCH(req: Request) {
  const meId = await getCurrentUserId()
  const body = await req.json()
  const { id, action } = body // action: accept | reject
  const swap = await db.swap.findUnique({ where: { id } })
  if (!swap) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (swap.offererId !== meId)
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })

  const updated = await db.swap.update({
    where: { id },
    data: { status: action === 'accept' ? 'accepted' : 'rejected' },
  })
  return NextResponse.json({ swap: updated })
}
