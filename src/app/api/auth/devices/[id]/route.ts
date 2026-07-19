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

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const { id } = await params

    const device = await db.device.findUnique({ where: { id } })
    if (!device) {
      return problem(404, 'Not found', 'Device not found.', requestId)
    }
    if (device.userId !== me.id) {
      return problem(403, 'Forbidden', 'You do not own this device.', requestId)
    }

    await db.$transaction(async (tx) => {
      await tx.device.update({
        where: { id },
        data: { trusted: false },
      })
      // Revoke any non-revoked sessions tied to this device.
      await tx.session.updateMany({
        where: { userId: me.id, deviceId: device.id, revokedAt: null },
        data: { revokedAt: new Date() },
      })
    })

    await auditLog({
      action: 'device.revoked',
      entityType: 'Device',
      entityId: device.id,
      actorId: me.id,
      after: { trusted: false },
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) {
      return problem(err.statusCode, err.message, err.message, requestId)
    }
    console.error('[DELETE /api/auth/devices/[id]]', err)
    return problem(500, 'Internal error', 'Internal error', requestId)
  }
}
