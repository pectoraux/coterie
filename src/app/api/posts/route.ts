import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser } from '@/lib/auth/session'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    await requireUser()
    const url = new URL(req.url)
    const userId = url.searchParams.get('userId')
    const limit = Math.min(50, parseInt(url.searchParams.get('limit') || '50'))

    const posts = await db.post.findMany({
      where: { active: true, ...(userId ? { userId } : {}) },
      include: { user: { select: { id: true, name: true, handle: true, avatarUrl: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })

    return NextResponse.json({
      posts: posts.map(p => ({ ...p, mediaUrls: JSON.parse(p.mediaUrls) })),
      nextCursor: null,
    })
  } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) }
}

export async function POST(req: Request) {
  try {
    const me = await requireUser()
    const { type, caption, mediaUrls, thumbnailUrl, profileId } = await req.json()
    if (!mediaUrls?.length) return NextResponse.json({ error: 'mediaUrls required' }, { status: 400 })

    const post = await db.post.create({
      data: { userId: me.id, profileId: profileId || null, type, caption: caption || null, mediaUrls: JSON.stringify(mediaUrls), thumbnailUrl: thumbnailUrl || mediaUrls[0] },
      include: { user: { select: { id: true, name: true, handle: true, avatarUrl: true, role: true } } },
    })
    return NextResponse.json({ post: { ...post, mediaUrls: JSON.parse(post.mediaUrls) } })
  } catch (e: unknown) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }) }
}
