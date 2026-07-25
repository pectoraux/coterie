import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser } from '@/lib/auth/session'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireUser()
    const { id } = await params
    const posts = await db.post.findMany({
      where: { profileId: id, active: true },
      include: { user: { select: { id: true, name: true, handle: true, avatarUrl: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })
    return NextResponse.json({ posts: posts.map(p => ({ ...p, mediaUrls: JSON.parse(p.mediaUrls) })) })
  } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) }
}
