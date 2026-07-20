import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { auditLog } from '@/lib/audit'
import { eventBus } from '@/lib/events/bus'
import type { PrismaTransaction } from '@/lib/events/bus'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await requirePermission('admin.featureflags.manage')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const flags = await db.featureFlag.findMany({
    orderBy: { key: 'asc' },
  })

  return NextResponse.json({
    items: flags.map((f) => ({
      id: f.id,
      key: f.key,
      description: f.description,
      enabled: f.enabled,
      rolloutPct: f.rolloutPct,
      updatedAt: f.updatedAt.toISOString(),
    })),
  })
}

export async function PATCH(req: Request) {
  let actor
  try {
    actor = await requirePermission('admin.featureflags.manage')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const body = await req.json().catch(() => ({}))
  const { key, enabled } = body as { key?: string; enabled?: boolean }
  if (!key || typeof enabled !== 'boolean') {
    return NextResponse.json({ error: 'key and enabled are required' }, { status: 400 })
  }

  try {
    const result = await db.$transaction(async (tx: PrismaTransaction) => {
      const before = await tx.featureFlag.findUnique({ where: { key } })
      if (!before) throw new AuthError(404, `Feature flag "${key}" not found.`)

      const updated = await tx.featureFlag.update({
        where: { key },
        data: { enabled },
      })

      await auditLog({
        action: 'featureflag.toggle',
        entityType: 'FeatureFlag',
        entityId: key,
        actorId: actor.id,
        before: { enabled: before.enabled },
        after: { enabled: updated.enabled },
        tx,
      })

      await eventBus.append(tx, {
        eventType: 'ConfigUpdated',
        aggregateType: 'FeatureFlag',
        aggregateId: key,
        actorId: actor.id,
        payload: { key, enabled: updated.enabled, before: before.enabled },
      })

      return updated
    })

    return NextResponse.json({
      flag: {
        id: result.id,
        key: result.key,
        description: result.description,
        enabled: result.enabled,
        rolloutPct: result.rolloutPct,
        updatedAt: result.updatedAt.toISOString(),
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
