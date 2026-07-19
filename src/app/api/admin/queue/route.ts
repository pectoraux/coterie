/**
 * Admin queue dashboard API.
 *
 *   GET    /api/admin/queue                    — stats + workers + recent DLQ
 *   POST   /api/admin/queue { jobId }          — requeue a DLQ job
 *   DELETE /api/admin/queue { jobId }          — cancel a queued job
 *
 * Requires the `admin.audit.view` permission (read) for GET and
 * `admin.finance.manage` for the mutating routes — these are the
 * existing admin tiers used by `/api/admin/overview`.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import {
  requirePermission,
  AuthError,
} from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'
import { workerRunner } from '@/lib/workers/runner'
import { getQueue } from '@/lib/workers/factory'
import { auditLog } from '@/lib/audit'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const requestId = newRequestId()
  try {
    await requirePermission('admin.audit.view')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  try {
    const url = new URL(req.url)
    const dlqLimit = Math.min(
      Math.max(Number(url.searchParams.get('dlqLimit') ?? 50), 1),
      200,
    )
    const dlqCursor = url.searchParams.get('dlqCursor') ?? undefined

    const { stats, workers, jobTypes, crons } = await workerRunner.getStats()
    const dlq = await workerRunner.getDLQ(dlqLimit, dlqCursor)

    // Surface the active provider name so the dashboard can show it.
    const providerName = getQueue().name

    return NextResponse.json({
      stats,
      workers,
      jobTypes,
      crons,
      provider: providerName,
      dlq: {
        jobs: dlq.jobs.map((j) => ({
          id: j.id,
          type: j.type,
          attempts: j.attempts,
          maxAttempts: j.maxAttempts,
          priority: j.priority,
          enqueuedAt: j.enqueuedAt.toISOString(),
          scheduledAt: j.scheduledAt ? j.scheduledAt.toISOString() : null,
          lastError: j.lastError ?? null,
          deadLetterReason: j.deadLetterReason,
          deadLetteredAt: j.deadLetteredAt
            ? j.deadLetteredAt.toISOString()
            : null,
          payload: j.payload,
        })),
        nextCursor: dlq.nextCursor,
      },
    })
  } catch (err) {
    console.error('[GET /api/admin/queue]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  const requestId = newRequestId()
  let actorId: string | null = null
  try {
    const me = await requirePermission('admin.finance.manage')
    actorId = me.id
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  try {
    const body = (await req.json().catch(() => ({}))) as { jobId?: string }
    if (!body.jobId) {
      return NextResponse.json(
        { error: 'jobId is required', requestId },
        { status: 400 },
      )
    }
    await workerRunner.requeueFromDLQ(body.jobId)
    await auditLog({
      action: 'admin.queue.requeue',
      entityType: 'Job',
      entityId: body.jobId,
      actorId,
      outcome: 'success',
      reason: 'requeued from DLQ via admin API',
    })
    return NextResponse.json({ ok: true, jobId: body.jobId })
  } catch (err) {
    console.error('[POST /api/admin/queue]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

export async function DELETE(req: Request) {
  const requestId = newRequestId()
  let actorId: string | null = null
  try {
    const me = await requirePermission('admin.finance.manage')
    actorId = me.id
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  try {
    const body = (await req.json().catch(() => ({}))) as { jobId?: string }
    if (!body.jobId) {
      return NextResponse.json(
        { error: 'jobId is required', requestId },
        { status: 400 },
      )
    }
    await workerRunner.cancelJob(body.jobId)
    await auditLog({
      action: 'admin.queue.cancel',
      entityType: 'Job',
      entityId: body.jobId,
      actorId,
      outcome: 'success',
      reason: 'cancelled via admin API',
    })
    return NextResponse.json({ ok: true, jobId: body.jobId })
  } catch (err) {
    console.error('[DELETE /api/admin/queue]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
