import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, AuthError } from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'

export const dynamic = 'force-dynamic'

function problem(status: number, title: string, detail: string, requestId: string) {
  return NextResponse.json(
    { type: 'about:blank', title, status, detail, requestId },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

/** Step 6 of onboarding: persist selected verification-category requests. */
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const body = await req.json().catch(() => ({}))
    const { selections } = body as {
      selections?: Array<{ category: string; price: number }>
    }

    const VALID = ['std', 'height', 'weight', 'photography', 'video', 'appearance']
    const sel = Array.isArray(selections) ? selections : []
    const cleaned = sel
      .filter((s) => s && VALID.includes(s.category) && typeof s.price === 'number' && s.price >= 0)
      .map((s) => ({ category: s.category, price: Number(s.price) }))

    if (cleaned.length === 0) {
      return NextResponse.json({ ok: true, created: 0 })
    }

    // Burn prior `requested` rows for the same categories so re-running the
    // step is idempotent.
    await db.verificationRequest.updateMany({
      where: {
        userId: me.id,
        state: 'requested',
        category: { in: cleaned.map((c) => c.category) },
      },
      data: { state: 'cancelled' },
    })

    const created = await db.$transaction(async (tx) => {
      const rows: Array<{ id: string; category: string }> = []
      for (const c of cleaned) {
        const r = await tx.verificationRequest.create({
          data: {
            userId: me.id,
            category: c.category,
            state: 'requested',
            cost: c.price,
          },
          select: { id: true, category: true },
        })
        rows.push(r)
      }
      return rows
    })

    await auditLog({
      action: 'onboarding.verifications',
      entityType: 'User',
      entityId: me.id,
      actorId: me.id,
      after: { requested: created.map((c) => c.category) },
      outcome: 'success',
    })

    return NextResponse.json({ ok: true, created: created.length })
  } catch (err) {
    if (err instanceof AuthError) {
      return problem(err.statusCode, err.message, err.message, requestId)
    }
    console.error('[POST /api/onboarding/verifications]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
