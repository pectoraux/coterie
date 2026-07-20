/**
 * PaySwap webhook catalog.
 *
 * Documents every webhook event PaySwap can deliver to
 * `POST /api/webhooks/payswap`. Each event has a typed payload schema and a
 * shared signature-header description (HMAC-SHA256 of the raw body).
 *
 * The full event envelope is also exposed as the `PaySwapWebhookEvent`
 * schema component (added to the OpenAPI components by the spec builder).
 *
 * Reference: `src/lib/payment/providers/payswap/webhook-handler.ts` is the
 * authoritative source — the schemas here mirror its `PaySwapWebhookEvent`
 * interface and the per-event handlers (handleDepositCompleted, …).
 *
 * Server-only. No routes. No tests.
 */

import type { OpenAPIDocument, SchemaObject, OperationObject } from './spec'

// ─────────────────────────────────────────────────────────────────────────────
// Shared envelope + data schemas
// ─────────────────────────────────────────────────────────────────────────────

export const PaySwapWebhookEventSchema: SchemaObject = {
  type: 'object',
  description:
    'Canonical PaySwap webhook envelope. The raw request body is signed with ' +
    'HMAC-SHA256 (secret = PAYSWAP_WEBHOOK_SECRET) and the digest is sent in ' +
    'the `X-PaySwap-Signature` header as lowercase hex.',
  properties: {
    id: { type: 'string', description: 'PaySwap event id (== WebhookEvent.externalId).', example: 'evt_abc123' },
    type: {
      type: 'string',
      description: 'Event type discriminator.',
      enum: [
        'deposit.completed',
        'deposit.failed',
        'withdrawal.completed',
        'withdrawal.failed',
        'transfer.completed',
        'wallet.balance_updated',
        'payout.completed',
        'payout.failed',
      ],
    },
    createdAt: { type: 'string', format: 'date-time', description: 'When PaySwap generated the event. Used for replay detection (rejected if older than 1 hour).' },
    data: {
      type: 'object',
      description: 'Event-specific data (subset of fields actually consumed by Coterie).',
      properties: {
        walletId: { type: 'string', nullable: true },
        intentId: { type: 'string', nullable: true, description: 'PaySwap intent id (== DepositIntent.providerChargeId).' },
        withdrawalId: { type: 'string', nullable: true, description: 'PaySwap withdrawal id (== WithdrawalIntent.providerPayoutId).' },
        transferId: { type: 'string', nullable: true, description: 'PaySwap transfer id (== TransferIntent.providerTransferId).' },
        txHash: { type: 'string', nullable: true, description: 'On-chain transaction hash (provider-specific).' },
        amount: { type: 'number', nullable: true },
        currency: { type: 'string', nullable: true },
        status: { type: 'string', nullable: true, description: 'Provider-specific status string.' },
      },
      additionalProperties: true,
    },
  },
  required: ['id', 'type', 'createdAt', 'data'],
}

// ─────────────────────────────────────────────────────────────────────────────
// Per-event payload schemas
// ─────────────────────────────────────────────────────────────────────────────

interface WebhookEventDef {
  name: string
  summary: string
  description: string
  dataSchema: SchemaObject
}

const events: WebhookEventDef[] = [
  {
    name: 'deposit.completed',
    summary: 'A deposit intent has been confirmed on-chain',
    description:
      'Credits the user wallet for the deposit amount. Idempotent: if the DepositIntent is already `confirmed`/`finalized` the handler returns early. Emits a `DepositCompleted` domain event + an in-app notification.',
    dataSchema: {
      type: 'object',
      properties: {
        walletId: { type: 'string' },
        intentId: { type: 'string' },
        txHash: { type: 'string' },
        amount: { type: 'number' },
        currency: { type: 'string' },
        status: { type: 'string' },
      },
    },
  },
  {
    name: 'deposit.failed',
    summary: 'A deposit intent has failed',
    description:
      'Marks the DepositIntent + PaymentIntent as failed. No balance change (we never credited). Emits `DepositFailed` + a notification.',
    dataSchema: {
      type: 'object',
      properties: {
        intentId: { type: 'string' },
        status: { type: 'string', description: 'Provider failure reason.' },
      },
    },
  },
  {
    name: 'withdrawal.completed',
    summary: 'A withdrawal has been paid out',
    description:
      'Finalizes the withdrawal — debits the previously-reserved lockedBalance, writes a debit LedgerEntry, and emits `WithdrawalCompleted`. Idempotent on the WithdrawalIntent status.',
    dataSchema: {
      type: 'object',
      properties: {
        walletId: { type: 'string' },
        withdrawalId: { type: 'string' },
        intentId: { type: 'string' },
        txHash: { type: 'string' },
        amount: { type: 'number' },
        currency: { type: 'string' },
        status: { type: 'string' },
      },
    },
  },
  {
    name: 'withdrawal.failed',
    summary: 'A withdrawal failed',
    description:
      'Rolls back the withdrawal — releases the reserved funds (locked → free), marks the intent failed, emits `WithdrawalFailed`, and notifies the user.',
    dataSchema: {
      type: 'object',
      properties: {
        walletId: { type: 'string' },
        withdrawalId: { type: 'string' },
        intentId: { type: 'string' },
        status: { type: 'string' },
      },
    },
  },
  {
    name: 'transfer.completed',
    summary: 'A wallet-to-wallet transfer has been confirmed',
    description:
      'Marks the TransferIntent as confirmed. The ledger movements (sender debit / recipient credit) were already written when the transfer was initiated; this is the final on-chain confirmation. Updates the PaymentIntent with the txHash.',
    dataSchema: {
      type: 'object',
      properties: {
        transferId: { type: 'string' },
        fromWalletId: { type: 'string' },
        toWalletId: { type: 'string' },
        txHash: { type: 'string' },
        amount: { type: 'number' },
        currency: { type: 'string' },
      },
    },
  },
  {
    name: 'wallet.balance_updated',
    summary: 'The provider reports the wallet balance changed',
    description:
      'Triggers a reconciliation check — creates a BalanceSnapshot comparing the provider\'s authoritative balance against the local ledger. The local ledger remains authoritative; the snapshot surfaces drift for finance review.',
    dataSchema: {
      type: 'object',
      properties: {
        walletId: { type: 'string', description: 'Provider wallet id (== Wallet.providerWalletId).' },
        amount: { type: 'number' },
        currency: { type: 'string' },
      },
    },
  },
  {
    name: 'payout.completed',
    summary: 'A direct fiat payout completed (rare)',
    description:
      'Audit-only handler. Payouts are normally tracked via WithdrawalIntent + the withdrawal.* events; this fires only for direct fiat payouts initiated outside the standard withdrawal flow.',
    dataSchema: {
      type: 'object',
      properties: {
        transferId: { type: 'string' },
        intentId: { type: 'string' },
        amount: { type: 'number' },
        currency: { type: 'string' },
      },
    },
  },
  {
    name: 'payout.failed',
    summary: 'A direct fiat payout failed (rare)',
    description:
      'Audit-only handler for direct fiat payout failures. See `payout.completed` for context.',
    dataSchema: {
      type: 'object',
      properties: {
        transferId: { type: 'string' },
        intentId: { type: 'string' },
        status: { type: 'string' },
      },
    },
  },
]

// ─────────────────────────────────────────────────────────────────────────────
// buildWebhooks — assemble the OpenAPI `webhooks` section
// ─────────────────────────────────────────────────────────────────────────────

export function buildWebhooks(): Record<string, { post: OperationObject }> {
  const out: Record<string, { post: OperationObject }> = {}
  for (const ev of events) {
    out[ev.name] = {
      post: {
        tags: ['webhooks'],
        summary: ev.summary,
        description: ev.description,
        operationId: `webhook_${ev.name.replace(/\./g, '_')}`,
        requestBody: {
          description:
            'Signed raw body. The `X-PaySwap-Signature` header carries the HMAC-SHA256 hex digest ' +
            'of the exact bytes received over the wire (NOT a re-serialised JSON form).',
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  id: { type: 'string', example: 'evt_abc123' },
                  type: { type: 'string', enum: [ev.name] },
                  createdAt: { type: 'string', format: 'date-time' },
                  data: ev.dataSchema,
                },
                required: ['id', 'type', 'createdAt', 'data'],
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Event accepted (or duplicate — idempotent on `id`).',
            content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' }, duplicate: { type: 'boolean' }, eventId: { type: 'string' } } } } },
          },
          401: {
            description: 'Signature verification failed (missing header, missing secret, or digest mismatch).',
            content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } },
          },
          500: {
            description: 'Handler error — PaySwap will retry with exponential backoff. The handler is idempotent so retries are safe.',
            content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } },
          },
        },
        security: [{ webhookSignature: [] }],
      },
    }
  }
  return out
}

/**
 * Side-effect: register the `PaySwapWebhookEvent` schema in the components.
 * This is appended to the document's component schemas by the spec builder
 * via `registerWebhookSchema(components)`.
 */
export function registerWebhookSchema(components: NonNullable<OpenAPIDocument['components']>): void {
  components.schemas.PaySwapWebhookEvent = PaySwapWebhookEventSchema
}
