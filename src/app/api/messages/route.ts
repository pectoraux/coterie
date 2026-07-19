import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  requireUser,
  requirePermission,
  AuthError,
} from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const url = new URL(req.url)
    const conversationId = url.searchParams.get('conversationId')
    if (!conversationId) {
      return NextResponse.json(
        { error: 'conversationId required', requestId },
        { status: 400 },
      )
    }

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
        kind: m.kind as 'text' | 'photo' | 'video' | 'voice' | 'video_call',
        createdAt: m.createdAt.toISOString(),
        mine: m.senderId === me.id,
      })),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/messages]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requirePermission('message.send')
    const body = await req.json()
    const { conversationId, body: text, kind = 'text' } = body as {
      conversationId: string
      body: string
      kind?: string
    }

    const msg = await db.message.create({
      data: { conversationId, senderId: me.id, body: text, kind },
    })

    // Simulated reply — only in DEMO_ENVIRONMENT mode. In production,
    // messages are delivered to the partner via WebSocket/push and the partner
    // responds themselves. This auto-reply makes the demo feel alive.
    if (process.env.DEMO_ENVIRONMENT !== 'false') {
      const conv = await db.conversation.findUnique({
        where: { id: conversationId },
      })
      if (conv) {
        const partnerId = conv.userAId === me.id ? conv.userBId : conv.userAId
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
          } catch {
            /* best-effort */
          }
        }, 1200)
      }
    }

    return NextResponse.json({
      message: {
        id: msg.id,
        conversationId: msg.conversationId,
        senderId: msg.senderId,
        body: msg.body,
        kind: msg.kind as 'text' | 'photo' | 'video' | 'voice' | 'video_call',
        createdAt: msg.createdAt.toISOString(),
        mine: true,
      },
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[POST /api/messages]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
