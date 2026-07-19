import { NextResponse } from 'next/server'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET() {
  const config = await db.appConfig.findUnique({ where: { id: 'singleton' } })
  if (!config) return NextResponse.json({ error: 'No config' }, { status: 404 })
  return NextResponse.json({
    config: {
      ...config,
      ratingPayoutMap: JSON.parse(config.ratingPayoutMap),
    },
  })
}

export async function PATCH(req: Request) {
  const body = await req.json()
  const allowed = [
    'maxProfilesSubscribed',
    'maxPartnersPerProfile',
    'platformFeePct',
    'upkeepPct',
    'reservePct',
    'escrowPct',
    'blockchain',
  ]
  const data: Record<string, unknown> = {}
  for (const k of allowed) {
    if (body[k] !== undefined) data[k] = body[k]
  }
  if (body.ratingPayoutMap) {
    data.ratingPayoutMap = JSON.stringify(body.ratingPayoutMap)
  }
  const config = await db.appConfig.update({
    where: { id: 'singleton' },
    data,
  })
  return NextResponse.json({
    config: { ...config, ratingPayoutMap: JSON.parse(config.ratingPayoutMap) },
  })
}
