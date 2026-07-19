import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, AuthError } from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

function problem(status: number, title: string, detail: string, requestId: string) {
  return NextResponse.json(
    { type: 'about:blank', title, status, detail, requestId },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const rows = await db.auditLog.findMany({
      where: { action: 'user.signin', actorId: me.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })

    return NextResponse.json({
      history: rows.map((r) => ({
        id: r.id,
        ip: r.ip ?? null,
        userAgent: r.userAgent ?? null,
        createdAt: r.createdAt.toISOString(),
        outcome: r.outcome,
        requestId: r.requestId ?? null,
      })),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return problem(err.statusCode, err.message, err.message, requestId)
    }
    console.error('[GET /api/auth/login-history]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
