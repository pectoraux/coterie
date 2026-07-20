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

  const items = await db.meeting.findMany({
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: {
      initiator: { select: { id: true, name: true, handle: true, avatarUrl: true } },
      receiver: { select: { id: true, name: true, handle: true, avatarUrl: true } },
    },
  })

  return NextResponse.json({
    items: items.map((m) => ({
      id: m.id,
      partnershipId: m.partnershipId,
      initiatorId: m.initiatorId,
      initiator: m.initiator,
      receiverId: m.receiverId,
      receiver: m.receiver,
      state: m.state,
      distanceM: m.distanceM,
      durationSec: m.durationSec,
      signature: m.signature,
      proofHash: m.proofHash,
      fraudFlags: m.fraudFlags,
      verifiedAt: m.verifiedAt ? m.verifiedAt.toISOString() : null,
      failureReason: m.failureReason,
      createdAt: m.createdAt.toISOString(),
    })),
  })
}
