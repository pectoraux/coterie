import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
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

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const { id } = await params

    const session = await db.session.findUnique({ where: { id } })
    if (!session) {
      return problem(404, 'Not found', 'Session not found.', requestId)
    }
    if (session.userId !== me.id) {
      return problem(403, 'Forbidden', 'You do not own this session.', requestId)
    }

    const cookieStore = await cookies()
    const nextAuthSession = cookieStore.get('next-auth.session-token')?.value
    const secureSession = cookieStore.get('__Secure-next-auth.session-token')?.value
    const currentSessionToken = secureSession || nextAuthSession
    if (currentSessionToken && session.sessionToken === currentSessionToken) {
      return problem(
        403,
        'Forbidden',
        'Cannot revoke the current session — use sign-out instead.',
        requestId,
      )
    }
    if (session.revokedAt) {
      return NextResponse.json({ ok: true, alreadyRevoked: true })
    }

    await db.session.update({
      where: { id },
      data: { revokedAt: new Date() },
    })

    await auditLog({
      action: 'session.revoked',
      entityType: 'Session',
      entityId: session.id,
      actorId: me.id,
      after: { revokedAt: new Date().toISOString() },
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) {
      return problem(err.statusCode, err.message, err.message, requestId)
    }
    console.error('[DELETE /api/auth/sessions/[id]]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
