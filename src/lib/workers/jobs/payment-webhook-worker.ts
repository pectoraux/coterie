/**
 * payment-webhook-worker
 *
 * Two responsibilities:
 *   1. `payment.webhook.retry` — re-dispatch failed WebhookProcessed
 *      outbox events whose handler previously threw (re-attempt via the
 *      outbox dispatcher). Practically a no-op because the outbox
 *      dispatcher already retries up to MAX_ATTEMPTS=5, but this worker
 *      exists so an admin can force-retry a specific webhook by enqueuing
 *      a job manually.
 *   2. `payment.intent.poll` — find PaymentIntents in `transferring` /
 *      `confirmed` state that haven't received a webhook in
 *      `PAYMENT_INTENT_POLL_TIMEOUT_MS` (default 5 min) and poll PaySwap
 *      for their current status, completing or failing them accordingly.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { eventBus } from '@/lib/events/bus'
import { auditLog } from '@/lib/audit'
import { registerWorker } from '../registry'

const DEFAULT_POLL_TIMEOUT_MS = 5 * 60 * 1000
const DEFAULT_BATCH = 50

interface WebhookRetryPayload {
  eventId?: string
  provider?: string
}

interface IntentPollPayload {
  intentId?: string
}

async function retryWebhook(payload: WebhookRetryPayload): Promise<void> {
  if (payload.eventId) {
    // Force re-dispatch of a single outbox event.
    const ev = await db.outboxEvent.findUnique({
      where: { id: payload.eventId },
    })
    if (ev && (ev.state === 'failed' || ev.state === 'pending')) {
      await db.outboxEvent.update({
        where: { id: ev.id },
        data: { state: 'pending', attempts: 0, lastError: null },
      })
      await eventBus.dispatchPending(1)
    }
    return
  }
  // Otherwise, dispatch a batch of pending/failed outbox events of any type.
  await eventBus.dispatchPending(DEFAULT_BATCH)
}

async function pollIntents(payload: IntentPollPayload): Promise<void> {
  const timeoutMs = Number(
    process.env.PAYMENT_INTENT_POLL_TIMEOUT_MS ?? DEFAULT_POLL_TIMEOUT_MS,
  )
  const cutoff = new Date(Date.now() - timeoutMs)

  const where = payload.intentId
    ? { id: payload.intentId }
    : {
        status: { in: ['transferring', 'confirmed'] },
        updatedAt: { lt: cutoff },
      }

  const intents = await db.paymentIntent.findMany({
    where,
    take: DEFAULT_BATCH,
    orderBy: { updatedAt: 'asc' },
  })

  for (const intent of intents) {
    try {
      // Lazy import — payswap client may not be configured.
      let status: string | undefined
      try {
        const payswap = await import(
          '@/lib/payment/providers/payswap/client'
        )
        if (!payswap.isPaySwapConfigured()) continue
        const client = payswap.createPaySwapClient()
        const result = await client.getTransaction(
          intent.providerTransactionId || intent.id,
        )
        status = result?.status
      } catch {
        // PaySwap not configured — skip.
        continue
      }

      if (!status) continue
      if (status === 'confirmed' || status === 'finalized') {
        // Mark the outbox WebhookProcessed event as pending to re-trigger
        // downstream handlers (funds release, notifications).
        await db.outboxEvent.updateMany({
          where: {
            eventType: 'WebhookProcessed',
            payload: { contains: intent.id },
            state: { in: ['pending', 'failed'] },
          },
          data: { state: 'pending', attempts: 0 },
        })
        await eventBus.dispatchPending(DEFAULT_BATCH)
      } else if (status === 'failed' || status === 'rolled_back') {
        await db.paymentIntent.update({
          where: { id: intent.id },
          data: { status: 'failed', failureReason: `PaySwap status: ${status}` },
        })
        auditLog({
          action: 'payment.intent.poll.failed',
          entityType: 'PaymentIntent',
          entityId: intent.id,
          actorId: null,
          outcome: 'failure',
          reason: `PaySwap returned ${status}`,
          after: { intentType: intent.intentType, amount: intent.amount },
        }).catch(() => {
          /* swallow */
        })
      }
    } catch (err: any) {
      // Don't let a single intent failure kill the batch.
      auditLog({
        action: 'payment.intent.poll.error',
        entityType: 'PaymentIntent',
        entityId: intent.id,
        actorId: null,
        outcome: 'failure',
        reason: err?.message ?? String(err),
      }).catch(() => {
        /* swallow */
      })
    }
  }
}

registerWorker('payment.webhook.retry', async (payload) => {
  await retryWebhook((payload as WebhookRetryPayload) ?? {})
})

registerWorker('payment.intent.poll', async (payload) => {
  await pollIntents((payload as IntentPollPayload) ?? {})
})
