/**
 * POST /api/v1/payments — create a payment intent (deposit).
 *
 * The Developer API exposes deposits only (not withdrawals or transfers —
 * those are higher-risk operations that require an interactive session).
 * The intent created here is identical to the one created via the in-app
 * wallet UI; PaySwap (or mock) handles the actual fiat collection.
 *
 * Auth: Bearer API key with `payments` scope.
 *
 * Server-only.
 */

import { withApiKey } from '@/lib/api/api-key-auth'
import { walletService } from '@/lib/payment/wallet-service'
import { newIdempotencyKey } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

interface CreatePaymentBody {
  amount?: number
  currency?: string
  fiatMethod?: string // card | momo | bank
  idempotencyKey?: string
}

export const POST = withApiKey(['payments', 'payments:write'], async (auth, req) => {
  const body = (await req.json().catch(() => ({}))) as CreatePaymentBody
  if (typeof body.amount !== 'number' || body.amount <= 0) {
    return Response.json(
      { error: 'amount (number > 0) is required.' },
      { status: 400 },
    )
  }
  const currency = body.currency?.trim() || 'tUSD'
  const fiatMethod = body.fiatMethod?.trim() || 'card'
  const idempotencyKey = body.idempotencyKey?.trim() || newIdempotencyKey('api')

  const result = await walletService.deposit(
    auth.userId,
    body.amount,
    currency,
    fiatMethod,
    idempotencyKey,
    auth.userId,
  )

  return Response.json(
    {
      intent: {
        intentId: result.intentId,
        status: result.status,
        amount: result.amount,
        currency: result.currency,
        providerRef: result.providerRef,
        balanceAfter: result.balanceAfter,
        ...(result.hostedUrl ? { hostedUrl: result.hostedUrl } : {}),
      },
    },
    { status: 201 },
  )
})
