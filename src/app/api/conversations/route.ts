import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, AuthError } from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const convs = await db.conversation.findMany({
      where: { OR: [{ userAId: me.id }, { userBId: me.id }] },
      include: {
        userA: { select: { id: true, name: true, handle: true, avatarUrl: true } },
        userB: { select: { id: true, name: true, handle: true, avatarUrl: true } },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { body: true, createdAt: true, readAt: true, senderId: true },
        },
      },
    })

    const conversations = convs
      .map((c) => {
        const partner = c.userAId === me.id ? c.userB : c.userA
        const last = c.messages[0]
        const unread =
          last && last.senderId !== me.id && !last.readAt ? 1 : 0
        return {
          id: c.id,
          partner: {
            id: partner.id,
            name: partner.name,
            handle: partner.handle,
            avatarUrl: partner.avatarUrl,
          },
          lastMessage: last?.body || '',
          lastAt: last?.createdAt.toISOString() || c.createdAt.toISOString(),
          unread,
        }
      })
      .sort(
        (a, b) =>
          new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime(),
      )

    return NextResponse.json({ conversations })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/conversations]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
