/**
 * PaySwap webhook receiver.
 *
 * Route: `POST /api/webhooks/payswap`
 *
 * Flow:
 *   1. Read the raw body (must be the exact bytes received over the wire —
 *      PaySwap signs the raw body, not a re-serialised JSON form, so we use
 *      `await req.text()`).
 *   2. Extract `X-PaySwap-Signature` header.
 *   3. `PaySwapWebhookHandler.parseWebhook` verifies the HMAC-SHA256
 *      signature + parses the canonical event envelope. Returns 401 on
 *      verification failure.
 *   4. Idempotency: look up `WebhookEvent` by `externalId` (== PaySwap's
 *      event `id`). If already processed → return 200 (PaySwap expects 2xx
 *      for delivered events; a duplicate is a no-op).
 *   5. Store the `WebhookEvent` row (verified=true, processed=false).
 *   6. `handleWebhookEvent(event)` — dispatch to the typed handler
 *      (`deposit.completed`, `withdrawal.failed`, …). Each handler is
 *      idempotent at the data layer.
 *   7. On success: mark `WebhookEvent.processed=true` + return 200.
 *      On failure: store `processingError`, return 500 so PaySwap retries
 *      with exponential backoff (the handler being idempotent means retries
 *      are safe).
 *
 * Excluded from CSRF + auth in `src/middleware.ts` (PaySwap is a server-to-
 * server caller with no Origin header and no session cookie).
 */

import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { newRequestId } from '@/lib/crypto'
import {
  parseWebhook,
  handleEvent,
  type PaySwapWebhookEvent,
} from '@/infrastructure/payments/payswap'

export const dynamic = 'force-dynamic'

// Max body size — PaySwap events are small JSON envelopes.
const MAX_BODY_BYTES = 64 * 1024

export async function POST(req: Request) {
  const requestId = newRequestId()
  const startedAt = Date.now()

  // 1. Read raw body.
  let rawBody: string
  try {
    rawBody = await req.text()
    if (rawBody.length > MAX_BODY_BYTES) {
      console.warn(
        `[PaySwap webhook] body too large (${rawBody.length} bytes); reqId=${requestId}`,
      )
      return NextResponse.json(
        { error: 'Body too large', requestId },
        { status: 413 },
      )
    }
  } catch (err) {
    console.error(
      `[PaySwap webhook] failed to read body:`,
      err instanceof Error ? err.message : err,
    )
    return NextResponse.json(
      { error: 'Invalid body', requestId },
      { status: 400 },
    )
  }

  // 2-3. Verify + parse.
  //
  // The new `parseWebhook` enforces BOTH signature validity AND timestamp
  // freshness (rejects events whose `X-PaySwap-Timestamp` is >5 min old or
  // in the future). The signing scheme is
  // `HMAC-SHA256(timestamp + rawBody, PAYSWAP_WEBHOOK_SECRET)` compared with
  // `timingSafeEqual`.
  const headers: Record<string, string> = {}
  req.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value
  })

  const parsed = parseWebhook(rawBody, headers)
  if (!parsed.verified || !parsed.event) {
    console.warn(
      `[PaySwap webhook] verification failed: ${parsed.error ?? 'unknown'}; reqId=${requestId}`,
    )
    return NextResponse.json(
      { error: 'Signature verification failed', requestId },
      { status: 401 },
    )
  }

  const event: PaySwapWebhookEvent = parsed.event

  // 4. Idempotency: check if already received.
  try {
    const existing = await db.webhookEvent.findUnique({
      where: { externalId: event.id },
      select: { id: true, processed: true, processingError: true },
    })
    if (existing) {
      if (existing.processed) {
        // Already processed — ack so PaySwap stops retrying.
        return NextResponse.json(
          { ok: true, duplicate: true, eventId: existing.id, requestId },
          { status: 200 },
        )
      }
      // Previously received but not processed (prior attempt crashed mid-way).
      // Fall through to reprocess.
    } else {
      // 5. Store the WebhookEvent row.
      await db.webhookEvent.create({
        data: {
          provider: 'payswap',
          eventType: event.type,
          externalId: event.id,
          payload: JSON.stringify(event),
          verified: true,
          processed: false,
          receivedAt: new Date(),
        },
      })
    }
  } catch (err) {
    // A race may produce a unique-constraint violation on externalId — treat
    // that as a duplicate and ack.
    if (err && typeof err === 'object' && 'code' in err && err.code === 'P2002') {
      return NextResponse.json(
        { ok: true, duplicate: true, requestId },
        { status: 200 },
      )
    }
    console.error(
      `[PaySwap webhook] failed to persist WebhookEvent:`,
      err instanceof Error ? err.message : err,
    )
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }

  // 6. Dispatch.
  try {
    await handleEvent(event)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(
      `[PaySwap webhook] handler error for event ${event.id} (${event.type}): ${message}`,
    )
    // Record the error and return 500 so PaySwap retries.
    try {
      await db.webhookEvent.updateMany({
        where: { externalId: event.id, processed: false },
        data: {
          processingError: message.slice(0, 2000),
        },
      })
    } catch {
      // Best-effort.
    }
    return NextResponse.json(
      { error: 'Webhook handler failed', requestId },
      { status: 500 },
    )
  }

  // 7. Mark processed.
  try {
    await db.webhookEvent.updateMany({
      where: { externalId: event.id, processed: false },
      data: {
        processed: true,
        processedAt: new Date(),
        processingError: null,
      },
    })
  } catch (err) {
    // The handler already succeeded — failing to flip the processed flag
    // just means PaySwap will redeliver, and the handler is idempotent.
    console.warn(
      `[PaySwap webhook] failed to mark processed (non-fatal):`,
      err instanceof Error ? err.message : err,
    )
  }

  const durationMs = Date.now() - startedAt
  console.log(
    `[PaySwap webhook] ${event.type} event=${event.id} ok ${durationMs}ms reqId=${requestId}`,
  )
  return NextResponse.json({ ok: true, requestId })
}

/**
 * GET — health probe (used by monitoring). Returns 200 if the route is
 * reachable; does NOT verify a signature.
 */
export async function GET() {
  return NextResponse.json({
    ok: true,
    provider: 'payswap',
    timestamp: new Date().toISOString(),
  })
}
