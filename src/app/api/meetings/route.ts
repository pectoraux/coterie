import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUserId } from '@/lib/domain'

export const dynamic = 'force-dynamic'

export async function GET() {
  const meId = await getCurrentUserId()
  const meetings = await db.meeting.findMany({
    where: { OR: [{ initiatorId: meId }, { receiverId: meId }] },
    include: { initiator: true, receiver: true },
    orderBy: { createdAt: 'desc' },
  })
  return NextResponse.json({
    meetings: meetings.map((m) => ({
      id: m.id,
      partnershipId: m.partnershipId,
      initiatorId: m.initiatorId,
      initiator: { id: m.initiator.id, name: m.initiator.name, avatarUrl: m.initiator.avatarUrl },
      receiverId: m.receiverId,
      receiver: { id: m.receiver.id, name: m.receiver.name, avatarUrl: m.receiver.avatarUrl },
      status: m.status,
      distanceM: m.distanceM,
      durationSec: m.durationSec,
      signature: m.signature,
      verifiedAt: m.verifiedAt ? m.verifiedAt.toISOString() : null,
      syncedAt: m.syncedAt ? m.syncedAt.toISOString() : null,
      createdAt: m.createdAt.toISOString(),
    })),
  })
}

// Simulate the offline-first proximity meeting verification
export async function POST(req: Request) {
  const meId = await getCurrentUserId()
  const body = await req.json()
  const { receiverId, partnershipId } = body

  // Simulated cryptographic challenge-response + BLE + GPS
  const distanceM = Math.round((0.3 + Math.random() * 0.6) * 10) / 10 // within 1m
  const durationSec = 180 + Math.floor(Math.random() * 60) // >= 3 min
  const signature = '0x' + Array.from({ length: 64 }, () =>
    Math.floor(Math.random() * 16).toString(16)
  ).join('')

  const meeting = await db.meeting.create({
    data: {
      partnershipId: partnershipId || null,
      initiatorId: meId,
      receiverId,
      status: 'verified',
      distanceM,
      durationSec,
      signature,
      verifiedAt: new Date(),
      syncedAt: new Date(), // auto-synced once connectivity returns
    },
    include: { initiator: true, receiver: true },
  })

  // Update partnership meeting count
  if (partnershipId) {
    await db.partnership.update({
      where: { id: partnershipId },
      data: { meetingsThisMonth: { increment: 1 } },
    })
  }

  return NextResponse.json({
    meeting: {
      id: meeting.id,
      status: meeting.status,
      distanceM: meeting.distanceM,
      durationSec: meeting.durationSec,
      signature: meeting.signature,
      verifiedAt: meeting.verifiedAt?.toISOString(),
      syncedAt: meeting.syncedAt?.toISOString(),
    },
  })
}
