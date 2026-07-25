import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser } from '@/lib/auth/session'

export const dynamic = 'force-dynamic'

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser()
    const { id } = await params
    const existing = await db.postLike.findUnique({ where: { postId_userId: { postId: id, userId: me.id } } })
    if (existing) {
      await db.postLike.delete({ where: { id: existing.id } })
      await db.post.update({ where: { id }, data: { likes: { decrement: 1 } } })
      return NextResponse.json({ liked: false })
    } else {
      await db.postLike.create({ data: { postId: id, userId: me.id } })
      await db.post.update({ where: { id }, data: { likes: { increment: 1 } } })
      return NextResponse.json({ liked: true })
    }
  } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) }
}
