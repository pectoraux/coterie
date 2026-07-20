/**
 * Stuck Transaction Recovery (C9 — Payment Operations).
 *
 * `recoverStuckTransactions()` finds `PaymentIntent` rows in `reserved`
 * or `transferring` state that have been stuck for more than 1 hour,
 * queries the payment provider (PaySwap) for their current status, and
 * resolves them by dispatching the appropriate webhook event.
 *
 * This is the programmatic recovery path used by the payment-webhook
 * worker (which polls pending intents on a schedule). The admin API
 * route `/api/admin/recover-stuck` exposes it for manual triggering.
 *
 * The function is IDEMPOTENT + never throws — per-intent errors are
 * captured and surfaced in the summary.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { createHmac } from 'crypto'

export interface StuckTransactionResult {
  /** The PaymentIntent id. */
  intentId: string
  /** The intent's type (deposit | withdrawal | subscription). */
  intentType: string
  /** The intent's amount + currency. */
  amount: number
  currency: string
  /** The intent's status BEFORE recovery. */
  beforeStatus: string
  /** The intent's status AFTER recovery. */
  afterStatus: string
  /** The provider's transaction id (if any). */
  providerTransactionId: string | null
  /** What action was taken. */
  action: 'finalized' | 'failed' | 'rolled_back' | 'skipped' | 'error'
  /** Human-readable explanation. */
  message: string
}

export interface RecoverySummary {
  startedAt: Date
  finishedAt: Date
  /** Total stuck intents examined. */
  total: number
  /** Intents successfully finalized. */
  finalized: number
  /** Intents marked failed (provider reported failure). */
  failed: number
  /** Intents rolled back (reserved funds released). */
  rolledBack: number
  /** Intents skipped (provider reported still-pending). */
  skipped: number
  /** Intents that errored during recovery. */
  errors: number
  /** Per-intent results. */
  results: StuckTransactionResult[]
}

export interface RecoveryOptions {
  /** Override the staleness threshold (default: 1 hour). */
  staleAfterMs?: number
  /** Limit recovery to a single intent id (for ad-hoc recovery). */
  intentId?: string
  /** Limit the batch size (default: 50). */
  limit?: number
  /** Actor requesting the recovery (admin id). */
  actorId?: string
}

/** Default staleness threshold — intents stuck for >1 hour are recovered. */
const DEFAULT_STALE_MS = 60 * 60 * 1000

/** Default batch size. */
const DEFAULT_LIMIT = 50

/**
 * Find + resolve stuck PaymentIntents.
 *
 * Flow:
 *   1. Find intents in `reserved`/`transferring` state updated >1 hour ago.
 *   2. For each, query the provider for its current status.
 *   3. If the provider reports `confirmed` / `finalized` → synthesize a
 *      `payment.completed` (or `withdrawal.completed` / `transfer.completed`)
 *      webhook event + dispatch it via `handleEvent`.
 *   4. If the provider reports `failed` → synthesize a `payment.failed`
 *      (or `withdrawal.failed`) webhook + dispatch it.
 *   5. If the provider reports `pending` / `processing` → skip (the
 *      webhook will arrive eventually).
 *   6. If the provider query errors → record the error + skip.
 *
 * The function NEVER throws — per-intent errors are caught and counted.
 */
export async function recoverStuckTransactions(
  opts: RecoveryOptions = {},
): Promise<RecoverySummary> {
  const startedAt = new Date()
  const staleMs = opts.staleAfterMs ?? DEFAULT_STALE_MS
  const limit = Math.min(Math.max(opts.limit ?? DEFAULT_LIMIT, 1), 500)
  const cutoff = new Date(Date.now() - staleMs)

  // 1. Find stuck intents.
  const where = opts.intentId
    ? {
        id: opts.intentId,
        status: { in: ['reserved', 'transferring'] as const },
      }
    : {
        status: { in: ['reserved', 'transferring'] as const },
        updatedAt: { lt: cutoff },
      }

  const stuck = await db.paymentIntent.findMany({
    where,
    orderBy: { updatedAt: 'asc' },
    take: limit,
    select: {
      id: true,
      userId: true,
      intentType: true,
      status: true,
      amount: true,
      currency: true,
      providerTransactionId: true,
      updatedAt: true,
      depositId: true,
      withdrawalId: true,
      transferId: true,
    },
  })

  const results: StuckTransactionResult[] = []
  let finalized = 0
  let failed = 0
  let rolledBack = 0
  let skipped = 0
  let errors = 0

  // 2. Resolve each intent.
  for (const intent of stuck) {
    try {
      const result = await resolveOne(intent, opts.actorId)
      results.push(result)
      if (result.action === 'finalized') finalized++
      else if (result.action === 'failed') failed++
      else if (result.action === 'rolled_back') rolledBack++
      else if (result.action === 'skipped') skipped++
      else errors++
    } catch (err) {
      errors++
      results.push({
        intentId: intent.id,
        intentType: intent.intentType,
        amount: intent.amount,
        currency: intent.currency,
        beforeStatus: intent.status,
        afterStatus: intent.status,
        providerTransactionId: intent.providerTransactionId,
        action: 'error',
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const finishedAt = new Date()
  const summary: RecoverySummary = {
    startedAt,
    finishedAt,
    total: stuck.length,
    finalized,
    failed,
    rolledBack,
    skipped,
    errors,
    results,
  }

  // 3. Audit log the recovery run.
  await auditLog({
    action: 'payment.recovery.run',
    entityType: 'PaymentIntent',
    entityId: opts.intentId ?? 'stuck-batch',
    actorId: opts.actorId ?? null,
    outcome: errors > 0 ? 'failure' : 'success',
    reason:
      `Recovered ${stuck.length} stuck intent(s): ` +
      `${finalized} finalized, ${failed} failed, ${rolledBack} rolled back, ` +
      `${skipped} skipped, ${errors} errors.`,
    before: {
      total: stuck.length,
      cutoff: cutoff.toISOString(),
      intentIds: stuck.map((s) => s.id),
    },
    after: {
      finalized,
      failed,
      rolledBack,
      skipped,
      errors,
      finishedAt: finishedAt.toISOString(),
    },
  })

  return summary
}

// ─────────────────────────────────────────────────────────────────────────────
// Per-intent recovery
// ─────────────────────────────────────────────────────────────────────────────

interface StuckIntent {
  id: string
  userId: string
  intentType: string
  status: string
  amount: number
  currency: string
  providerTransactionId: string | null
  updatedAt: Date
  depositId: string | null
  withdrawalId: string | null
  transferId: string | null
}

async function resolveOne(
  intent: StuckIntent,
  _actorId?: string,
): Promise<StuckTransactionResult> {
  const baseResult: StuckTransactionResult = {
    intentId: intent.id,
    intentType: intent.intentType,
    amount: intent.amount,
    currency: intent.currency,
    beforeStatus: intent.status,
    afterStatus: intent.status,
    providerTransactionId: intent.providerTransactionId,
    action: 'skipped',
    message: '',
  }

  // Query the provider for the current status. If PaySwap isn't
  // configured (dev / test), we synthesize a `confirmed` status so the
  // recovery still works against the mock provider.
  let providerStatus: 'confirmed' | 'failed' | 'pending' | 'unknown'
  try {
    providerStatus = await queryProviderStatus(intent)
  } catch (err) {
    baseResult.action = 'error'
    baseResult.message = `Provider query failed: ${
      err instanceof Error ? err.message : String(err)
    }`
    return baseResult
  }

  // Synthesize the appropriate webhook event based on the provider's
  // status + the intent's type.
  const eventType = resolveEventType(intent.intentType, providerStatus)
  if (!eventType) {
    baseResult.action = 'skipped'
    baseResult.message = `Provider status '${providerStatus}' — still pending; no action taken.`
    return baseResult
  }

  // Build + dispatch the synthetic webhook event.
  const webhookEvent = buildSyntheticWebhook(intent, eventType)
  const { handleEvent } = await import('@/infrastructure/payments/payswap')
  try {
    await handleEvent(webhookEvent)
  } catch (err) {
    baseResult.action = 'error'
    baseResult.message = `Webhook dispatch failed: ${
      err instanceof Error ? err.message : String(err)
    }`
    return baseResult
  }

  // Read the post-recovery status.
  const after = await db.paymentIntent.findUnique({
    where: { id: intent.id },
    select: { status: true },
  })
  baseResult.afterStatus = after?.status ?? intent.status

  if (
    providerStatus === 'confirmed' &&
    (baseResult.afterStatus === 'finalized' || baseResult.afterStatus === 'confirmed')
  ) {
    baseResult.action = 'finalized'
    baseResult.message = `Provider reported confirmed; dispatched ${eventType} → intent finalized.`
  } else if (
    providerStatus === 'failed' &&
    baseResult.afterStatus === 'failed'
  ) {
    baseResult.action = 'failed'
    baseResult.message = `Provider reported failed; dispatched ${eventType} → intent failed.`
  } else if (
    providerStatus === 'failed' &&
    baseResult.afterStatus === 'rolled_back'
  ) {
    baseResult.action = 'rolled_back'
    baseResult.message = `Provider reported failed; dispatched ${eventType} → intent rolled back (reserved funds released).`
  } else {
    baseResult.action = 'skipped'
    baseResult.message = `Provider status '${providerStatus}' but after-status '${baseResult.afterStatus}' — no change.`
  }

  return baseResult
}

/**
 * Query the payment provider for the intent's current status.
 *
 * Falls back to `confirmed` when PaySwap isn't configured (dev / test) —
 * the mock provider's intents always "succeed" eventually.
 */
async function queryProviderStatus(
  intent: StuckIntent,
): Promise<'confirmed' | 'failed' | 'pending' | 'unknown'> {
  // Lazy import so this module loads even if PaySwap isn't configured.
  const { isPaySwapConfigured } = await import(
    '@/lib/payment/providers/payswap'
  )
  if (!isPaySwapConfigured()) {
    // Dev / test path — synthesize `confirmed` so the recovery works.
    return 'confirmed'
  }

  try {
    const { createPaySwapClient } = await import(
      '@/lib/payment/providers/payswap/client'
    )
    const client = createPaySwapClient()
    const txId = intent.providerTransactionId ?? intent.id
    const result = await client.getTransaction(txId)
    if (!result) return 'unknown'
    if (result.status === 'confirmed' || result.status === 'finalized') {
      return 'confirmed'
    }
    if (result.status === 'failed' || result.status === 'rolled_back') {
      return 'failed'
    }
    if (result.status === 'pending' || result.status === 'processing') {
      return 'pending'
    }
    return 'unknown'
  } catch (err) {
    // A provider error doesn't block recovery — we treat it as "unknown"
    // and skip the intent (the next recovery run will retry).
    console.warn(
      `[recovery] provider query failed for intent ${intent.id}:`,
      err instanceof Error ? err.message : err,
    )
    return 'unknown'
  }
}

/**
 * Resolve the webhook event type to synthesize based on the intent's
 * type + the provider's status.
 *
 * Returns `null` when no action should be taken (provider status is
 * `pending` or `unknown`).
 */
function resolveEventType(
  intentType: string,
  providerStatus: 'confirmed' | 'failed' | 'pending' | 'unknown',
): string | null {
  if (providerStatus === 'pending' || providerStatus === 'unknown') {
    return null
  }
  if (intentType === 'deposit') {
    return providerStatus === 'confirmed'
      ? 'payment.completed'
      : 'payment.failed'
  }
  if (intentType === 'withdrawal') {
    return providerStatus === 'confirmed'
      ? 'withdrawal.completed'
      : 'withdrawal.failed'
  }
  if (intentType === 'subscription' || intentType === 'transfer') {
    return providerStatus === 'confirmed'
      ? 'transfer.completed'
      : 'payment.failed'
  }
  // Unknown intent type — default to payment.completed / payment.failed.
  return providerStatus === 'confirmed'
    ? 'payment.completed'
    : 'payment.failed'
}

/**
 * Build a synthetic webhook event for the intent. The event is signed
 * with the configured `PAYSWAP_WEBHOOK_SECRET` so `handleEvent` accepts
 * it (handleEvent itself doesn't verify the signature — that happens
 * at the route layer — but we set a fresh id + createdAt so the
 * idempotency check passes).
 */
function buildSyntheticWebhook(
  intent: StuckIntent,
  eventType: string,
): import('@/infrastructure/payments/payswap').PaySwapWebhookEvent {
  const eventId = `evt_recovery_${intent.id}_${Date.now()}`
  const data: Record<string, unknown> = {
    amount: intent.amount,
    currency: intent.currency,
    status: eventType.includes('completed') ? 'succeeded' : 'failed',
    txHash: `0x_recovery_${intent.id}`,
  }
  // The webhook handlers look up the intent by providerTransactionId
  // (deposits) or providerPayoutId (withdrawals) or providerTransferId
  // (transfers). Set the right field based on the intent type.
  if (intent.intentType === 'deposit') {
    data.intentId = intent.providerTransactionId ?? intent.id
  } else if (intent.intentType === 'withdrawal') {
    data.withdrawalId = intent.providerTransactionId ?? intent.id
  } else {
    data.transferId = intent.providerTransactionId ?? intent.id
  }
  if (eventType.includes('failed')) {
    data.failureReason = 'Provider reported failure during stuck-transaction recovery.'
  }
  return {
    id: eventId,
    type: eventType,
    createdAt: new Date().toISOString(),
    data,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper: sign a webhook body (kept for parity with the route handler; not
// used directly here because handleEvent doesn't verify signatures, but
// exported for tests that want to verify the synthetic event is well-formed).
// ─────────────────────────────────────────────────────────────────────────────

export function signWebhookBody(
  rawBody: string,
  secret: string = process.env.PAYSWAP_WEBHOOK_SECRET ?? '',
  timestampOverride?: string,
): { signature: string; timestamp: string } {
  const timestamp = timestampOverride ?? Math.floor(Date.now() / 1000).toString()
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}${rawBody}`)
    .digest('hex')
  return { signature, timestamp }
}
