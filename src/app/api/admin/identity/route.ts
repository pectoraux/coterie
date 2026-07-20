/**
 * Admin identity verification routes (L4).
 *
 * GET /api/admin/identity — list pending manual-review verifications.
 * PATCH /api/admin/identity — approve / reject a manual verification.
 *
 * Auth: requires `admin.identity.manage` permission (ADMIN / SUPER_ADMIN).
 * Audit: `identity.admin.list`, `identity.admin.approve`, `identity.admin.reject`.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requirePermission, AuthError } from '@/lib/auth/session'
import {
  adminApproveManual,
  adminRejectManual,
} from '@/lib/identity/service'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const requestId = newRequestId()
  let actor
  try {
    actor = await requirePermission('admin.identity.manage')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  const url = new URL(req.url)
  const statusFilter = url.searchParams.get('status') || 'submitted'
  const limit = Math.min(
    Math.max(parseInt(url.searchParams.get('limit') || '50', 10), 1),
    200,
  )

  const rows = await db.identityVerification.findMany({
    where: { status: statusFilter },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      // The IdentityDocument has a 1:1 back-rel; only `extractedData`
      // + holderName + documentType are needed for the admin queue.
    },
  })

  // Join the user + document for display.
  const userIds = Array.from(new Set(rows.map((r) => r.userId)))
  const users = await db.user.findMany({
    where: { id: { in: userIds } },
    select: {
      id: true,
      name: true,
      email: true,
      handle: true,
      avatarUrl: true,
    },
  })
  const userMap = new Map(users.map((u) => [u.id, u]))

  const docs = await db.identityDocument.findMany({
    where: { verificationId: { in: rows.map((r) => r.id) } },
  })
  const docMap = new Map(docs.map((d) => [d.verificationId, d]))

  return NextResponse.json({
    requestId,
    actor: { id: actor.id, name: actor.name },
    items: rows.map((r) => {
      const doc = docMap.get(r.id)
      const user = userMap.get(r.userId)
      return {
        id: r.id,
        status: r.status,
        documentType: r.documentType,
        provider: r.provider,
        trustScoreBoost: r.trustScoreBoost,
        createdAt: r.createdAt.toISOString(),
        verifiedAt: r.verifiedAt?.toISOString() ?? null,
        expiresAt: r.expiresAt?.toISOString() ?? null,
        user: user
          ? {
              id: user.id,
              name: user.name,
              email: user.email,
              handle: user.handle,
              avatarUrl: user.avatarUrl,
            }
          : null,
        document: doc
          ? {
              holderName: doc.holderName,
              documentType: doc.documentType,
              nationality: doc.nationality,
              gender: doc.gender,
              dateOfBirth: doc.dateOfBirth?.toISOString() ?? null,
              frontImageRef: doc.frontImageRef,
              backImageRef: doc.backImageRef,
              selfieImageRef: doc.selfieImageRef,
              extractedData: doc.extractedData,
            }
          : null,
      }
    }),
  })
}

interface PatchBody {
  verificationId?: string
  action?: 'approve' | 'reject'
  reason?: string
  trustScoreBoost?: number
}

export async function PATCH(req: Request) {
  const requestId = newRequestId()
  let actor
  try {
    actor = await requirePermission('admin.identity.manage')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  const body = (await req.json().catch(() => ({}))) as PatchBody
  if (!body.verificationId || !body.action) {
    return NextResponse.json(
      { error: 'verificationId and action are required.', requestId },
      { status: 400 },
    )
  }
  if (body.action !== 'approve' && body.action !== 'reject') {
    return NextResponse.json(
      { error: "action must be 'approve' or 'reject'.", requestId },
      { status: 400 },
    )
  }
  if (body.action === 'reject' && !body.reason) {
    return NextResponse.json(
      { error: 'reason is required when rejecting.', requestId },
      { status: 400 },
    )
  }

  try {
    if (body.action === 'approve') {
      await adminApproveManual({
        verificationId: body.verificationId,
        actorId: actor.id,
        trustScoreBoost: body.trustScoreBoost,
        reason: body.reason,
      })
    } else {
      await adminRejectManual({
        verificationId: body.verificationId,
        actorId: actor.id,
        reason: body.reason ?? '',
      })
    }
    return NextResponse.json({ ok: true, requestId })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Operation failed'
    const status = msg.includes('not found') ? 404 : msg.includes('already') ? 409 : 500
    return NextResponse.json({ error: msg, requestId }, { status })
  }
}
