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

/** Final step of onboarding: mark the user as onboarded. */
export async function POST() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()

    const updated = await db.user.update({
      where: { id: me.id },
      data: { isOnboarded: true },
    })

    await auditLog({
      action: 'onboarding.complete',
      entityType: 'User',
      entityId: me.id,
      actorId: me.id,
      after: { isOnboarded: true },
      outcome: 'success',
    })

    return NextResponse.json({ ok: true, isOnboarded: updated.isOnboarded })
  } catch (err) {
    if (err instanceof AuthError) {
      return problem(err.statusCode, err.message, err.message, requestId)
    }
    console.error('[POST /api/onboarding/complete]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
