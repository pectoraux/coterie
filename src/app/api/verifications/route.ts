import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUser, loadVerifications } from '@/lib/domain'
import type { VerificationBadge, VerificationCategory } from '@/lib/types'

export const dynamic = 'force-dynamic'

export async function GET() {
  const me = await getCurrentUser()
  const verifs = await loadVerifications(me.id)
  return NextResponse.json({ verifications: verifs })
}

// Purchase / initiate a verification
export async function POST(req: Request) {
  const me = await getCurrentUser()
  const body = await req.json()
  const { category } = body as { category: VerificationCategory }

  const existing = await db.verification.findFirst({
    where: { userId: me.id, category },
  })
  if (existing && existing.status === 'pending')
    return NextResponse.json({ error: 'Already pending' }, { status: 400 })

  const cost: Record<VerificationCategory, number> = {
    std: 45,
    height: 15,
    weight: 15,
    photography: 120,
    video: 200,
    appearance: 60,
  }

  if (existing) {
    const updated = await db.verification.update({
      where: { id: existing.id },
      data: { status: 'pending', provider: null, value: null },
    })
    return NextResponse.json({ verification: updated, cost: cost[category] })
  }

  const v = await db.verification.create({
    data: { userId: me.id, category, status: 'pending' },
  })
  return NextResponse.json({ verification: v, cost: cost[category] })
}
