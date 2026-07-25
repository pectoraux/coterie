import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser } from '@/lib/auth/session'

export const dynamic = 'force-dynamic'

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireUser()
    const { id } = await params
    const comments = await db.postComment.findMany({
      where: { postId: id },
      include: { user: { select: { id: true, name: true, handle: true, avatarUrl: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })
    return NextResponse.json({ comments })
  } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser()
    const { id } = await params
    const { body } = await req.json()
    if (!body?.trim()) return NextResponse.json({ error: 'Comment cannot be empty' }, { status: 400 })

    const comment = await db.postComment.create({
      data: { postId: id, userId: me.id, body: body.trim() },
      include: { user: { select: { id: true, name: true, handle: true, avatarUrl: true } } },
    })
    await db.post.update({ where: { id }, data: { comments: { increment: 1 } } })
    return NextResponse.json({ comment })
  } catch (e: unknown) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }) }
}
