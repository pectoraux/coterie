import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUserId } from '@/lib/domain'

export const dynamic = 'force-dynamic'

export async function GET() {
  const meId = await getCurrentUserId()
  const convs = await db.conversation.findMany({
    where: { OR: [{ userAId: meId }, { userBId: meId }] },
    include: {
      userA: true,
      userB: true,
      messages: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
  })

  const conversations = convs
    .map((c) => {
      const partner = c.userAId === meId ? c.userB : c.userA
      const last = c.messages[0]
      return {
        id: c.id,
        partner: { id: partner.id, name: partner.name, handle: partner.handle, avatarUrl: partner.avatarUrl },
        lastMessage: last?.body || '',
        lastAt: last?.createdAt.toISOString() || c.createdAt.toISOString(),
        unread: 0,
      }
    })
    .sort((a, b) => new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime())

  return NextResponse.json({ conversations })
}
