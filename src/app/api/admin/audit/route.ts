import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requirePermission, AuthError } from '@/lib/auth/session'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    await requirePermission('admin.audit.view')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const url = new URL(req.url)
  const cursor = url.searchParams.get('cursor') || undefined
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '50', 10), 1), 200)
  const actorId = url.searchParams.get('actor') || undefined
  const action = url.searchParams.get('action') || undefined
  const entity = url.searchParams.get('entity') || undefined
  const from = url.searchParams.get('from') || undefined
  const to = url.searchParams.get('to') || undefined

  const where: Record<string, unknown> = {}
  if (actorId) where.actorId = actorId
  if (action) where.action = { contains: action }
  if (entity) where.entityType = entity
  if (from || to) {
    const r: Record<string, Date> = {}
    if (from) r.gte = new Date(from)
    if (to) r.lte = new Date(to)
    where.createdAt = r
  }

  const rows = await db.auditLog.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    include: { relations: true },
  })

  const hasMore = rows.length > limit
  const items = hasMore ? rows.slice(0, limit) : rows

  return NextResponse.json({
    items: items.map((r) => ({
      id: r.id,
      actorId: r.actorId,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      before: r.before,
      after: r.after,
      ip: r.ip,
      userAgent: r.userAgent,
      requestId: r.requestId,
      correlationId: r.correlationId,
      outcome: r.outcome,
      reason: r.reason,
      createdAt: r.createdAt.toISOString(),
    })),
    nextCursor: hasMore ? items[items.length - 1]?.id ?? null : null,
    hasMore,
  })
}
