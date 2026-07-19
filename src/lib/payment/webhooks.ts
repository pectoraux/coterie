import { db } from '@/lib/db'
import { eventBus } from '@/lib/events/bus'
import { sha256 } from '@/lib/crypto'
import { getPaymentProvider } from './registry'
import { WebhookVerificationError } from './errors'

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
 *   3. Emit a `WebhookProcessed` outbox event (inside the same transaction as
 *      the `WebhookEvent` insert) so downstream handlers can react to provider
 *      notifications (charge refunds, payout settlements, transfer confirmations,
 *      …) atomically.
 *
 * This function is the ONLY entry point for inbound provider webhooks. Route
 * handlers receive the raw body + headers and delegate here.
 */

export interface ProcessWebhookResult {
  /** True if this call newly processed the event; false if it was a duplicate. */
  processed: boolean
  /** The `WebhookEvent` id (existing or newly created). */
  eventId: string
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
      },
      metadata: {
        provider: providerName,
        externalEventType: type,
        externalId,
      },
    })

    return { processed: true, eventId: event.id }
  })
}
