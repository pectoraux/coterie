import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAdmin, AuthError } from '@/lib/auth/session'
import { eventBus } from '@/lib/events/bus'
import { auditLog } from '@/lib/audit'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

const PUBLIC_FIELDS = [
  'maxProfilesSubscribed',
  'maxPartnersPerProfile',
  'platformFeePct',
  'upkeepPct',
  'reservePct',
  'escrowPct',
  'blockchain',
  'paymentProvider',
  'meetingMinDistanceM',
  'meetingMinDurationSec',
  'meetingProofTtlHours',
  'recWeights',
] as const

function serializeConfig(c: Awaited<ReturnType<typeof db.appConfig.findUnique>>) {
  if (!c) return null
  return {
    ...c,
    ratingPayoutMap: JSON.parse(c.ratingPayoutMap),
  }
}

export async function GET() {
  const requestId = newRequestId()
  try {
    const config = await db.appConfig.findUnique({
      where: { id: 'singleton' },
    })
    if (!config) {
      return NextResponse.json(
        { error: 'No config', requestId },
        { status: 404 },
      )
    }
    return NextResponse.json({ config: serializeConfig(config) })
  } catch (err) {
    console.error('[GET /api/config]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

export async function PATCH(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireAdmin()
    const body = await req.json()

    const before = await db.appConfig.findUnique({
      where: { id: 'singleton' },
    })

    const data: Record<string, unknown> = {}
    for (const k of PUBLIC_FIELDS) {
      if (body[k] !== undefined) data[k] = body[k]
    }
    if (body.ratingPayoutMap) {
      data.ratingPayoutMap = JSON.stringify(body.ratingPayoutMap)
    }

    const config = await db.appConfig.update({
      where: { id: 'singleton' },
      data,
    })

    // Emit ConfigUpdated + audit (so finance / support teams can trace changes).
    await db.$transaction(async (tx) => {
      await eventBus.append(tx, {
        eventType: 'ConfigUpdated',
        aggregateType: 'Config',
        aggregateId: 'singleton',
        actorId: me.id,
        payload: {
          before: before
            ? {
                ...before,
                ratingPayoutMap: JSON.parse(before.ratingPayoutMap),
              }
            : null,
          after: serializeConfig(config),
          actorId: me.id,
        },
        metadata: { requestId },
      })
    })

    await auditLog({
      action: 'config.edit',
      entityType: 'AppConfig',
      entityId: 'singleton',
      actorId: me.id,
      requestId,
      before: before
        ? { ...before, ratingPayoutMap: JSON.parse(before.ratingPayoutMap) }
        : null,
      after: serializeConfig(config),
    })

    return NextResponse.json({ config: serializeConfig(config) })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[PATCH /api/config]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
