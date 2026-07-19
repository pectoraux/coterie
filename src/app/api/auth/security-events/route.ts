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

const SECURITY_ACTIONS = [
  'user.signin',
  'user.signout',
  'user.suspended',
  'user.reactivated',
  'role.changed',
  'session.revoked',
  'device.revoked',
  'password.reset',
] as const

export async function GET(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const url = new URL(req.url)
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '50', 10) || 50, 200)

    const rows = await db.auditLog.findMany({
      where: {
        actorId: me.id,
        action: { in: SECURITY_ACTIONS as unknown as string[] },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })

    return NextResponse.json({
      events: rows.map((r) => ({
        id: r.id,
        action: r.action,
        ip: r.ip ?? null,
        userAgent: r.userAgent ?? null,
        createdAt: r.createdAt.toISOString(),
        outcome: r.outcome,
        reason: r.reason ?? null,
      })),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return problem(err.statusCode, err.message, err.message, requestId)
    }
    console.error('[GET /api/auth/security-events]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
