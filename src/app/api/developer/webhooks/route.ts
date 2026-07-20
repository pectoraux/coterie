/**
 * /api/developer/webhooks — manage the developer's webhook endpoints.
 *
 * GET  — list endpoints.
 * POST — register a new endpoint. The `secret` returned is used to verify
 *        outgoing webhook signatures; it is shown ONCE.
 *
 * Auth: requires a signed-in user with an APPROVED developer account.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requireUser, AuthError } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { randomBytes } from '@/lib/crypto'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

const ALLOWED_EVENTS = new Set([
  'payment.completed',
  'payment.failed',
  'withdrawal.completed',
  'withdrawal.failed',
  'transfer.completed',
  'subscription.created',
  'subscription.cancelled',
  'identity.verified',
  'identity.rejected',
])

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const developer = await db.developer.findFirst({
      where: { userId: me.id },
      orderBy: { createdAt: 'desc' },
    })
    if (!developer) {
      return NextResponse.json(
        { error: 'You do not have a developer account.', requestId },
        { status: 404 },
      )
    }
    if (developer.status !== 'approved') {
      return NextResponse.json(
        { error: `Developer account is ${developer.status}.`, requestId },
        { status: 403 },
      )
    }
    const endpoints = await db.webhookEndpoint.findMany({
      where: { developerId: developer.id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        url: true,
        events: true,
        active: true,
        lastTriggeredAt: true,
        failureCount: true,
        createdAt: true,
      },
    })
    return NextResponse.json({
      requestId,
      endpoints: endpoints.map((e) => ({
        ...e,
        events: parseEvents(e.events),
        lastTriggeredAt: e.lastTriggeredAt ? e.lastTriggeredAt.toISOString() : null,
        createdAt: e.createdAt.toISOString(),
      })),
    })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Internal error', requestId },
      { status },
    )
  }
}

interface CreateWebhookBody {
  url?: string
  events?: string[]
}

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const body = (await req.json().catch(() => ({}))) as CreateWebhookBody

    const developer = await db.developer.findFirst({
      where: { userId: me.id },
      orderBy: { createdAt: 'desc' },
    })
    if (!developer) {
      return NextResponse.json(
        { error: 'You do not have a developer account.', requestId },
        { status: 404 },
      )
    }
    if (developer.status !== 'approved') {
      return NextResponse.json(
        { error: `Developer account is ${developer.status}.`, requestId },
        { status: 403 },
      )
    }

    const url = body.url?.trim()
    if (!url || !/^https?:\/\/.+/.test(url)) {
      return NextResponse.json(
        { error: 'url must be a valid http(s) URL.', requestId },
        { status: 400 },
      )
    }
    const events = (body.events ?? []).filter((e) => ALLOWED_EVENTS.has(e))
    if (events.length === 0) {
      return NextResponse.json(
        {
          error: `events must be a non-empty subset of: ${[...ALLOWED_EVENTS].join(', ')}.`,
          requestId,
        },
        { status: 400 },
      )
    }

    const secret = `whsec_${randomBytes(24).toString('hex')}`
    const created = await db.webhookEndpoint.create({
      data: {
        developerId: developer.id,
        url,
        events: JSON.stringify(events),
        secret,
        active: true,
      },
    })

    await auditLog({
      action: 'developer.webhook.register',
      entityType: 'WebhookEndpoint',
      entityId: created.id,
      actorId: me.id,
      after: { url, events },
    })

    return NextResponse.json(
      {
        requestId,
        webhook: {
          id: created.id,
          url: created.url,
          events,
          active: created.active,
          createdAt: created.createdAt.toISOString(),
        },
        // Returned ONCE — used to verify incoming webhook signatures.
        secret,
      },
      { status: 201 },
    )
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    console.error('[POST /api/developer/webhooks]', e)
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Operation failed', requestId },
      { status },
    )
  }
}

function parseEvents(raw: string): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed.filter((s): s is string => typeof s === 'string')
    }
  } catch {
    /* fall through */
  }
  return []
}
