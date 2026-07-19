import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUserId } from '@/lib/domain'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const meId = await getCurrentUserId()
  const url = new URL(req.url)
  const conversationId = url.searchParams.get('conversationId')
  if (!conversationId)
    return NextResponse.json({ error: 'conversationId required' }, { status: 400 })

  const messages = await db.message.findMany({
    where: { conversationId },
    orderBy: { createdAt: 'asc' },
  })
  return NextResponse.json({
    messages: messages.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      senderId: m.senderId,
      body: m.body,
      kind: m.kind,
      createdAt: m.createdAt.toISOString(),
      mine: m.senderId === meId,
    })),
  })
}

export async function POST(req: Request) {
  const meId = await getCurrentUserId()
  const body = await req.json()
  const { conversationId, body: text, kind = 'text' } = body

  const msg = await db.message.create({
    data: { conversationId, senderId: meId, body: text, kind },
  })

  // Simulated reply
  const conv = await db.conversation.findUnique({ where: { id: conversationId } })
  if (conv) {
    const partnerId = conv.userAId === meId ? conv.userBId : conv.userAId
    setTimeout(async () => {
      try {
        await db.message.create({
          data: {
            conversationId,
            senderId: partnerId,
            body: 'Understood. Talk soon.',
            kind: 'text',
          },
        })
      } catch {}
    }, 1200)
  }

  return NextResponse.json({
    message: {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      body: msg.body,
      kind: msg.kind,
      createdAt: msg.createdAt.toISOString(),
      mine: true,
    },
  })
}
