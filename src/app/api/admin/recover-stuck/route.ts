/**
 * Admin Stuck Transaction Recovery API (C9 — Payment Operations).
 *
 * POST /api/admin/recover-stuck
 *   Triggers a recovery pass for stuck PaymentIntents (intents in
 *   `reserved` or `transferring` state for more than 1 hour).
 *
 *   Body (optional):
 *     - intentId   (string) — limit recovery to a single intent.
 *     - staleAfterMs (number) — override the staleness threshold.
 *     - limit      (number) — batch size (default 50, max 500).
 *
 *   Admin-only (requires `admin.audit.view` permission — recovery is
 *   an audited financial operation).
 *
 *   Returns a `RecoverySummary` with per-intent results.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import {
  recoverStuckTransactions,
  type RecoveryOptions,
} from '@/lib/payments/recovery'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  let actor
  try {
    actor = await requirePermission('admin.audit.view')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  // Parse the optional body.
  let body: Record<string, unknown> = {}
  try {
    const text = await req.text()
    if (text.trim()) body = JSON.parse(text) as Record<string, unknown>
  } catch {
    // Empty / invalid body — use defaults.
  }

  const opts: RecoveryOptions = { actorId: actor.id }
  if (typeof body.intentId === 'string' && body.intentId.length > 0) {
    opts.intentId = body.intentId
  }
  if (typeof body.staleAfterMs === 'number' && body.staleAfterMs > 0) {
    opts.staleAfterMs = body.staleAfterMs
  }
  if (typeof body.limit === 'number' && body.limit > 0) {
    opts.limit = body.limit
  }

  try {
    const summary = await recoverStuckTransactions(opts)
    return NextResponse.json({
      actorId: actor.id,
      summary,
    })
  } catch (e) {
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : 'Recovery failed',
      },
      { status: 500 },
    )
  }
}

/**
 * GET — preview the stuck intents that WOULD be recovered (dry-run).
 * Returns the list of stuck PaymentIntents without actually resolving them.
 */
export async function GET(req: Request) {
  let actor
  try {
    actor = await requirePermission('admin.audit.view')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const url = new URL(req.url)
  const intentId = url.searchParams.get('intentId') ?? undefined
  const staleAfterMs = Number(url.searchParams.get('staleAfterMs') ?? 0) || undefined
  const limit = Number(url.searchParams.get('limit') ?? 50)

  // Reuse the recovery module's discovery logic by calling
  // recoverStuckTransactions with a single-intent filter — but that would
  // actually resolve the intent. Instead, query the DB directly for the
  // dry-run preview.
  const { db } = await import('@/lib/db')
  const staleMs = staleAfterMs ?? 60 * 60 * 1000
  const cutoff = new Date(Date.now() - staleMs)
  const where = intentId
    ? { id: intentId, status: { in: ['reserved', 'transferring'] as const } }
    : {
        status: { in: ['reserved', 'transferring'] as const },
        updatedAt: { lt: cutoff },
      }

  const stuck = await db.paymentIntent.findMany({
    where,
    orderBy: { updatedAt: 'asc' },
    take: Math.min(Math.max(limit, 1), 500),
    select: {
      id: true,
      userId: true,
      intentType: true,
      status: true,
      amount: true,
      currency: true,
      providerTransactionId: true,
      updatedAt: true,
    },
  })

  return NextResponse.json({
    actorId: actor.id,
    total: stuck.length,
    staleAfterMs: staleMs,
    cutoff: cutoff.toISOString(),
    intents: stuck.map((i) => ({
      ...i,
      ageMs: Date.now() - i.updatedAt.getTime(),
      ageMin: Math.round((Date.now() - i.updatedAt.getTime()) / 1000 / 60),
    })),
  })
}
