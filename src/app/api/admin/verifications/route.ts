import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { auditLog } from '@/lib/audit'
import type { PrismaTransaction } from '@/lib/events/bus'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await requirePermission('admin.verification.assign')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const requests = await db.verificationRequest.findMany({
    where: {
      state: { in: ['requested', 'scheduled', 'in_progress'] },
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      user: { select: { id: true, name: true, email: true, handle: true, avatarUrl: true } },
    },
  })

  // List potential agents (VERIFICATION_AGENT role).
  const agents = await db.user.findMany({
    where: { role: 'VERIFICATION_AGENT', status: 'active' },
    select: { id: true, name: true, email: true },
    orderBy: { name: 'asc' },
  })
  const agentMap = new Map(agents.map((a) => [a.id, a]))

  return NextResponse.json({
    items: requests.map((r) => ({
      id: r.id,
      category: r.category,
      state: r.state,
      cost: r.cost,
      provider: r.provider,
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
      user: r.user,
      agentId: r.agentId,
      agent: r.agentId ? agentMap.get(r.agentId) ?? null : null,
    })),
    agents,
  })
}

export async function PATCH(req: Request) {
  let actor
  try {
    actor = await requirePermission('admin.verification.assign')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const body = await req.json().catch(() => ({}))
  const { id, agentId } = body as { id?: string; agentId?: string | null }
  if (!id) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 })
  }

  try {
    const updated = await db.$transaction(async (tx: PrismaTransaction) => {
      const before = await tx.verificationRequest.findUnique({ where: { id } })
      if (!before) throw new AuthError(404, 'Verification request not found.')

      const result = await tx.verificationRequest.update({
        where: { id },
        data: { agentId: agentId ?? null },
      })

      await auditLog({
        action: 'verification.assign',
        entityType: 'VerificationRequest',
        entityId: id,
        actorId: actor.id,
        before: { agentId: before.agentId },
        after: { agentId: result.agentId },
        tx,
      })

      return result
    })

    return NextResponse.json({
      verification: {
        id: updated.id,
        agentId: updated.agentId,
        state: updated.state,
      },
    })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Operation failed' },
      { status },
    )
  }
}
