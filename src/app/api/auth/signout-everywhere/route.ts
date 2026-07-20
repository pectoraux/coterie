import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, AuthError } from '@/lib/auth/session'
import { auditLog } from '@/lib/audit'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

function problem(status: number, title: string, detail: string, requestId: string) {
  return NextResponse.json(
    { type: 'about:blank', title, status, detail, requestId },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

export async function POST() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()

    const result = await db.$transaction(async (tx) => {
      const sessions = await tx.session.updateMany({
        where: { userId: me.id, revokedAt: null },
        data: { revokedAt: new Date() },
      })
      await tx.device.updateMany({
        where: { userId: me.id },
        data: { trusted: false },
      })
      return sessions.count
    })

    await auditLog({
      action: 'session.revoked',
      entityType: 'User',
      entityId: me.id,
      actorId: me.id,
      after: { revokedAll: true, count: result },
      reason: 'signout-everywhere',
    })

    return NextResponse.json({ ok: true, revoked: result })
  } catch (err) {
    if (err instanceof AuthError) {
      return problem(err.statusCode, err.message, err.message, requestId)
    }
    console.error('[POST /api/auth/signout-everywhere]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
