/**
 * POST /api/v1/transfers — create a peer-to-peer transfer.
 *
 * Body:
 *   { toUserId, amount, currency?, purpose?, idempotencyKey? }
 *
 * Auth: Bearer API key with `payments:write` scope. The sender is the
 * developer's underlying Coterie user. The recipient must be any active
 * Coterie user.
 *
 * Server-only.
 */

import { withApiKey } from '@/lib/api/api-key-auth'
import { walletService } from '@/lib/payment/wallet-service'
import { newIdempotencyKey } from '@/lib/crypto'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

interface CreateTransferBody {
  toUserId?: string
  amount?: number
  currency?: string
  purpose?: string
  idempotencyKey?: string
}

const ALLOWED_PURPOSES = new Set([
  'subscription',
  'tip',
  'refund',
  'p2p',
  'goods',
  'services',
])

export const POST = withApiKey(['payments:write', 'transfers'], async (auth, req) => {
  const body = (await req.json().catch(() => ({}))) as CreateTransferBody
  if (!body.toUserId) {
    return Response.json(
      { error: 'toUserId is required.' },
      { status: 400 },
    )
  }
  if (typeof body.amount !== 'number' || body.amount <= 0) {
    return Response.json(
      { error: 'amount (number > 0) is required.' },
      { status: 400 },
    )
  }
  const purpose = body.purpose?.trim() || 'p2p'
  if (!ALLOWED_PURPOSES.has(purpose)) {
    return Response.json(
      { error: `purpose must be one of: ${[...ALLOWED_PURPOSES].join(', ')}.` },
      { status: 400 },
    )
  }

  // Verify recipient exists and is active.
  const recipient = await db.user.findUnique({
    where: { id: body.toUserId },
    select: { id: true, status: true },
  })
  if (!recipient) {
    return Response.json(
      { error: 'Recipient user not found.' },
      { status: 404 },
    )
  }
  if (recipient.status !== 'active') {
    return Response.json(
      { error: `Recipient account is ${recipient.status}.` },
      { status: 422 },
    )
  }

  const currency = body.currency?.trim() || 'tUSD'
  const idempotencyKey = body.idempotencyKey?.trim() || newIdempotencyKey('api-tfr')

  const result = await walletService.transfer(
    auth.userId,
    body.toUserId,
    body.amount,
    currency,
    purpose,
    idempotencyKey,
    auth.userId,
  )

  return Response.json(
    {
      transfer: {
        intentId: result.intentId,
        status: result.status,
        amount: result.amount,
        currency: result.currency,
        purpose: result.purpose,
        providerRef: result.providerRef,
        fromBalanceAfter: result.fromBalanceAfter,
        toBalanceAfter: result.toBalanceAfter,
      },
    },
    { status: 201 },
  )
})
