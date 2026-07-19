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

/** Step 7 of onboarding: set the user's discovery interests (JSON array). */
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const body = await req.json().catch(() => ({}))
    const { interests } = body as { interests?: string[] }

    const cleaned = Array.isArray(interests)
      ? Array.from(
          new Set(
            interests
              .map((i) => String(i || '').trim())
              .filter((s) => s.length >= 2 && s.length <= 32)
              .slice(0, 24),
          ),
        )
      : []

    await db.user.update({
      where: { id: me.id },
      data: { interests: JSON.stringify(cleaned) },
    })

    await auditLog({
      action: 'onboarding.interests',
      entityType: 'User',
      entityId: me.id,
      actorId: me.id,
      after: { interests: cleaned },
      outcome: 'success',
    })

    return NextResponse.json({ ok: true, interests: cleaned })
  } catch (err) {
    if (err instanceof AuthError) {
      return problem(err.statusCode, err.message, err.message, requestId)
    }
    console.error('[POST /api/onboarding/interests]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
