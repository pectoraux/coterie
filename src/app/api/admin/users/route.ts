import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { auditLog } from '@/lib/audit'
import { eventBus } from '@/lib/events/bus'
import type { PrismaTransaction } from '@/lib/events/bus'
import type { Role } from '@prisma/client'

export const dynamic = 'force-dynamic'

const ROLES: Role[] = [
  'GUEST', 'USER', 'VERIFIED_USER', 'MODERATOR',
  'VERIFICATION_AGENT', 'FINANCE', 'SUPPORT', 'ADMIN', 'SUPER_ADMIN',
]

export async function GET(req: Request) {
  try {
    await requirePermission('admin.users.manage')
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
  const q = url.searchParams.get('q') || undefined
  const role = url.searchParams.get('role') || undefined
  const status = url.searchParams.get('status') || undefined

  const where: Record<string, unknown> = {}
  if (q) {
    where.OR = [
      { name: { contains: q } },
      { email: { contains: q } },
      { handle: { contains: q } },
    ]
  }
  if (role) where.role = role
  if (status) where.status = status

  const rows = await db.user.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      name: true,
      email: true,
      handle: true,
      role: true,
      status: true,
      avatarUrl: true,
      isOnboarded: true,
      twinBalance: true,
      createdAt: true,
      lastLoginAt: true,
    },
  })

  const hasMore = rows.length > limit
  const items = hasMore ? rows.slice(0, limit) : rows

  return NextResponse.json({
    items: items.map((u) => ({
      ...u,
      createdAt: u.createdAt.toISOString(),
      lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    })),
    nextCursor: hasMore ? items[items.length - 1]?.id ?? null : null,
    hasMore,
  })
}

export async function PATCH(req: Request) {
  let actor
  try {
    actor = await requirePermission('admin.users.manage')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const body = await req.json().catch(() => ({}))
  const { id, action, role } = body as {
    id?: string
    action?: 'suspend' | 'reactivate' | 'change-role'
    role?: string
  }
  if (!id || !action) {
    return NextResponse.json({ error: 'id and action are required' }, { status: 400 })
  }

  if (action === 'change-role' && (!role || !ROLES.includes(role as Role))) {
    return NextResponse.json({ error: 'Invalid role' }, { status: 400 })
  }

  try {
    const result = await db.$transaction(async (tx: PrismaTransaction) => {
      const before = await tx.user.findUnique({ where: { id } })
      if (!before) throw new AuthError(404, 'User not found.')
      if (before.id === actor.id && (action === 'suspend' || action === 'change-role')) {
        throw new AuthError(400, 'You cannot modify your own account this way.')
      }

      let updated = before
      let eventType: string
      let actionLabel: string

      if (action === 'suspend') {
        if (before.status === 'suspended') {
          throw new AuthError(409, 'User is already suspended.')
        }
        updated = await tx.user.update({
          where: { id },
          data: { status: 'suspended' },
        })
        eventType = 'UserSuspended'
        actionLabel = 'user.suspend'
      } else if (action === 'reactivate') {
        if (before.status !== 'suspended' && before.status !== 'locked') {
          throw new AuthError(409, 'User is not suspended or locked.')
        }
        updated = await tx.user.update({
          where: { id },
          data: { status: 'active' },
        })
        eventType = 'UserReactivated'
        actionLabel = 'user.reactivate'
      } else {
        // change-role
        updated = await tx.user.update({
          where: { id },
          data: { role: role as Role },
        })
        eventType = 'RoleChanged'
        actionLabel = 'user.role.change'
      }

      await auditLog({
        action: actionLabel,
        entityType: 'User',
        entityId: id,
        actorId: actor.id,
        before: {
          role: before.role,
          status: before.status,
        },
        after: {
          role: updated.role,
          status: updated.status,
        },
        tx,
      })

      await eventBus.append(tx, {
        eventType,
        aggregateType: 'User',
        aggregateId: id,
        actorId: actor.id,
        payload: {
          before: { role: before.role, status: before.status },
          after: { role: updated.role, status: updated.status },
        },
      })

      return updated
    })

    return NextResponse.json({
      user: {
        id: result.id,
        name: result.name,
        email: result.email,
        handle: result.handle,
        role: result.role,
        status: result.status,
        avatarUrl: result.avatarUrl,
        isOnboarded: result.isOnboarded,
        twinBalance: result.twinBalance,
      },
    })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Operation failed' },
      { status },
    )
  }
}
