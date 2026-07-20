/**
 * GET /api/v1/payments/[id] — fetch a payment intent's current status.
 *
 * Auth: Bearer API key with `payments` or `read` scope. The intent must
 * belong to the developer's underlying Coterie user.
 *
 * Server-only.
 */

import { withApiKey } from '@/lib/api/api-key-auth'
import { walletService } from '@/lib/payment/wallet-service'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

export const GET = withApiKey(['payments', 'read'], async (auth, req) => {
  const url = new URL(req.url, 'http://localhost')
  const id = url.pathname.split('/').pop()!
  const intent = await db.paymentIntent.findUnique({ where: { id: id! } })
  if (!intent || intent.userId !== auth.userId) {
    return Response.json(
      { error: 'Payment intent not found.' },
      { status: 404 },
    )
  }
  const full = await walletService.getPaymentIntent(intent.id)
  return Response.json({
    intent: {
      id: intent.id,
      intentType: intent.intentType,
      status: intent.status,
      amount: intent.amount,
      currency: intent.currency,
      providerRef: intent.blockchainHash,
      providerTransferId: intent.providerTransferId,
      createdAt: intent.createdAt.toISOString(),
      updatedAt: intent.updatedAt.toISOString(),
      deposit: full?.deposit
        ? {
            id: full.deposit.id,
            fiatMethod: full.deposit.fiatMethod,
            fiatAmount: full.deposit.fiatAmount,
            fiatCurrency: full.deposit.fiatCurrency,
            status: full.deposit.status,
          }
        : null,
      withdrawal: full?.withdrawal
        ? {
            id: full.withdrawal.id,
            payoutId: full.withdrawal.payoutId,
            payoutStatus: full.withdrawal.payoutStatus,
            status: full.withdrawal.status,
          }
        : null,
      transfer: full?.transfer
        ? {
            id: full.transfer.id,
            fromWalletId: full.transfer.fromWalletId,
            toWalletId: full.transfer.toWalletId,
            purpose: full.transfer.purpose,
            status: full.transfer.status,
          }
        : null,
    },
  })
})
