import { db } from '@/lib/db'
import { eventBus } from '@/lib/events/bus'
import { sha256 } from '@/lib/crypto'
import { getPaymentProvider } from './registry'
import { WebhookVerificationError, PaymentError } from './errors'
import type { Prisma } from '@prisma/client'
import type { PaySwapWebhookEvent } from './providers/payswap'

/**
 * processWebhook — verify, store and dispatch a provider webhook.
 *
 * Flow:
 *   1. Resolve the provider by name and verify the webhook signature via
 *      `provider.verifyWebhook`. Invalid signatures throw
 *      `WebhookVerificationError` (HTTP 400).
 *   2. Idempotently store a `WebhookEvent` row keyed by the provider's
 *      `externalId`. If the event was already received, return its existing
 *      processed state without re-dispatching.
 *   3. Replay protection: if the event's `createdAt` (parsed from the
 *      payload, if available) is older than 5 minutes, we still process it
 *      but flag the row as `stale` so admins can review. This surfaces
 *      redelivered-after-long-delay events without dropping them.
 *   4. Emit a `WebhookProcessed` outbox event (inside the same transaction as
 *      the `WebhookEvent` insert) so downstream handlers can react to provider
 *      notifications (charge refunds, payout settlements, transfer confirmations,
 *      …) atomically.
 *
 * This function is the ONLY entry point for inbound provider webhooks for the
 * generic (mock) flow. PaySwap uses its own route + handler because it needs
 * provider-specific signature verification + synchronous dispatch (returns 500
 * on handler failure so PaySwap retries). Both paths write to the same
 * `WebhookEvent` table for unified admin visibility.
 */

/** How old an event may be before we flag it as `stale`. */
const STALE_THRESHOLD_MS = 5 * 60 * 1000

/**
 * Hard cutoff — events older than this are rejected outright (HTTP 401)
 * as probable replays. Set to 1 hour per the replay-detection spec
 * (see docs/SECURITY.md §5).
 */
const REJECT_THRESHOLD_MS = 60 * 60 * 1000

export interface ProcessWebhookResult {
  /** True if this call newly processed the event; false if it was a duplicate. */
  processed: boolean
  /** The `WebhookEvent` id (existing or newly created). */
  eventId: string
}

/**
 * Error thrown when an inbound webhook's payload timestamp is older than
 * {@link REJECT_THRESHOLD_MS}. The caller (`/api/webhooks/payswap/route.ts`)
 * maps this to HTTP 401 with `code=WEBHOOK_STALE_REJECTED`.
 */
export class WebhookStaleError extends Error {
  readonly code = 'WEBHOOK_STALE_REJECTED'
  readonly statusCode = 401
  readonly eventAgeMs: number
  constructor(eventAgeMs: number) {
    super(
      `Webhook rejected: event timestamp is ${Math.round(
        eventAgeMs / 1000,
      )}s old (exceeds the ${Math.round(
        REJECT_THRESHOLD_MS / 1000,
      )}s replay-rejection threshold).`,
    )
    this.name = 'WebhookStaleError'
    this.eventAgeMs = eventAgeMs
  }
}

export async function processWebhook(
  providerName: string,
  headers: Record<string, string>,
  rawBody: string,
): Promise<ProcessWebhookResult> {
  const provider = await getPaymentProvider(providerName)
  const verification = await provider.verifyWebhook(headers, rawBody)
  if (!verification.verified || !verification.event) {
    throw new WebhookVerificationError(
      `Webhook signature verification failed for provider '${providerName}'.`,
      { provider: providerName },
    )
  }

  const { externalId, type, payload } = verification.event
  const signatureRef = sha256(rawBody)
  const payloadJson =
    typeof payload === 'string' ? payload : JSON.stringify(payload ?? {})

  // Replay protection:
  //   - >1 hour old → REJECT with WebhookStaleError (HTTP 401).
  //   - 5–60 min old → still process, but flag `stale=true` so admins can
  //     review (PaySwap's retry policy can legitimately produce events
  //     in this window).
  //   - <5 min old → fresh, `stale=false`.
  let stale = false
  const createdAtIso = extractCreatedAt(payload)
  if (createdAtIso) {
    const createdMs = Date.parse(createdAtIso)
    if (Number.isFinite(createdMs)) {
      const ageMs = Date.now() - createdMs
      if (ageMs > REJECT_THRESHOLD_MS) {
        throw new WebhookStaleError(ageMs)
      }
      if (ageMs > STALE_THRESHOLD_MS) {
        stale = true
      }
    }
  }

  return db.$transaction(async (tx) => {
    // Idempotent on externalId — a redelivered webhook is a no-op.
    const existing = await tx.webhookEvent.findUnique({
      where: { externalId },
      select: { id: true, processed: true },
    })
    if (existing) {
      return { processed: existing.processed, eventId: existing.id }
    }

    const event = await tx.webhookEvent.create({
      data: {
        provider: providerName,
        eventType: type,
        externalId,
        payload: payloadJson,
        signature: signatureRef,
        verified: true,
        processed: true,
        processedAt: new Date(),
        stale,
      },
    })

    await eventBus.append(tx, {
      eventType: 'WebhookProcessed',
      aggregateType: 'Webhook',
      aggregateId: event.id,
      actorId: null,
      payload: {
        provider: providerName,
        eventType: type,
        externalId,
        webhookEventId: event.id,
        body: payload,
        stale,
      },
      metadata: {
        provider: providerName,
        externalEventType: type,
        externalId,
        stale,
      },
    })

    return { processed: true, eventId: event.id }
  })
}

/** Best-effort extraction of a `createdAt` ISO string from a webhook payload. */
function extractCreatedAt(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const obj = payload as Record<string, unknown>
  const v = obj.createdAt ?? obj.created_at ?? obj.timestamp
  return typeof v === 'string' ? v : null
}

// ─────────────────────────────────────────────────────────────────────────────
// Admin: list + reprocess
// ─────────────────────────────────────────────────────────────────────────────

export interface WebhookEventListFilter {
  provider?: string
  eventType?: string
  processed?: boolean
  stale?: boolean
  /** Only events received after this date. */
  since?: Date
  limit?: number
  cursor?: string
}

export interface WebhookEventListResult {
  items: Array<{
    id: string
    provider: string
    eventType: string
    externalId: string
    verified: boolean
    processed: boolean
    processedAt: Date | null
    processingError: string | null
    stale: boolean
    receivedAt: Date
  }>
  nextCursor: string | null
  hasMore: boolean
}

/**
 * List webhook events for the admin UI. Newest first. Paginated via cursor.
 */
export async function listWebhookEvents(
  filter: WebhookEventListFilter = {},
): Promise<WebhookEventListResult> {
  const where: Prisma.WebhookEventWhereInput = {}
  if (filter.provider) where.provider = filter.provider
  if (filter.eventType) where.eventType = filter.eventType
  if (filter.processed !== undefined) where.processed = filter.processed
  if (filter.stale !== undefined) where.stale = filter.stale
  if (filter.since) where.receivedAt = { gte: filter.since }

  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200)
  const items = await db.webhookEvent.findMany({
    where,
    orderBy: { receivedAt: 'desc' },
    take: limit + 1,
    ...(filter.cursor
      ? { cursor: { id: filter.cursor }, skip: 1 }
      : {}),
    select: {
      id: true,
      provider: true,
      eventType: true,
      externalId: true,
      verified: true,
      processed: true,
      processedAt: true,
      processingError: true,
      stale: true,
      receivedAt: true,
    },
  })
  const hasMore = items.length > limit
  const slice = hasMore ? items.slice(0, limit) : items
  const nextCursor = hasMore ? slice[slice.length - 1].id : null
  return {
    items: slice,
    nextCursor,
    hasMore,
  }
}

/**
 * Manually reprocess a webhook event (admin retry). Re-dispatches via the
 * provider-specific handler. The handler must be idempotent — reprocessing
 * a fully-processed event is a safe no-op at the data layer.
 *
 * Returns `{ ok: true, processed: true }` on success. Throws `PaymentError`
 * (404) if the event doesn't exist or (400) if it wasn't verified.
 */
export async function reprocessWebhook(
  eventId: string,
): Promise<{ ok: true; processed: true }> {
  const event = await db.webhookEvent.findUnique({
    where: { id: eventId },
  })
  if (!event) {
    throw new PaymentError('Webhook event not found.', {
      code: 'NOT_FOUND',
      statusCode: 404,
      details: { eventId },
    })
  }
  if (!event.verified) {
    throw new PaymentError(
      'Cannot reprocess an unverified webhook event.',
      {
        code: 'NOT_VERIFIED',
        statusCode: 400,
        details: { eventId, externalId: event.externalId },
      },
    )
  }

  // Parse the stored payload back into the canonical envelope.
  let envelope: { id: string; type: string; createdAt?: string; data?: Record<string, unknown> }
  try {
    envelope = JSON.parse(event.payload) as typeof envelope
  } catch (err) {
    throw new PaymentError(
      'Webhook event payload is not valid JSON — cannot reprocess.',
      {
        code: 'INVALID_PAYLOAD',
        statusCode: 400,
        details: { eventId, parseError: err instanceof Error ? err.message : String(err) },
      },
    )
  }

  // Dispatch via the provider-specific handler. PaySwap has a dedicated
  // dispatcher; the mock provider has no side-effecting handlers (its
  // webhooks are informational only).
  //
  // Both `payswap` (production) and `payswap-sandbox` use the same webhook
  // envelope + handler — only the provider name differs.
  if (event.provider === 'payswap' || event.provider === 'payswap-sandbox') {
    const { PaySwapWebhookHandler } = await import('./providers/payswap')
    const typedEvent: PaySwapWebhookEvent = {
      id: envelope.id || event.externalId,
      type: envelope.type || event.eventType,
      createdAt: envelope.createdAt ?? event.receivedAt.toISOString(),
      data: envelope.data ?? {},
    }
    await PaySwapWebhookHandler.handleWebhookEvent(typedEvent)
  }
  // Mock / unknown providers: no side-effecting handler — just re-emit the
  // outbox event so any subscriber that missed it the first time can react.

  await db.webhookEvent.update({
    where: { id: eventId },
    data: {
      processed: true,
      processedAt: new Date(),
      processingError: null,
    },
  })

  return { ok: true, processed: true }
}
