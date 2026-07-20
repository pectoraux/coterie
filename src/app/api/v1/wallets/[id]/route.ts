/**
 * GET /api/v1/wallets/[id] — wallet detail + live balance.
 *
 * Auth: Bearer API key with `wallets` scope. The wallet must belong to the
 * developer's underlying Coterie user.
 *
 * Server-only.
 */

import { withApiKey } from '@/lib/api/api-key-auth'
import { walletService } from '@/lib/payment/wallet-service'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

export const GET = withApiKey(['wallets', 'read'], async (auth, req) => {
  const url = new URL(req.url, 'http://localhost')
  const id = url.pathname.split('/').pop()!
  const wallet = await db.wallet.findUnique({ where: { id } })
  if (!wallet || wallet.userId !== auth.userId) {
    return Response.json(
      { error: 'Wallet not found.' },
      { status: 404 },
    )
  }
  // Refresh the balance from the WalletService (cross-checks the provider if stale).
  const balance = await walletService.getBalance(auth.userId, wallet.currency)
  return Response.json({
    wallet: {
      id: wallet.id,
      userId: wallet.userId,
      currency: wallet.currency,
      balance: balance.balance,
      lockedBalance: balance.lockedBalance,
      totalBalance: balance.totalBalance,
      providerWalletId: wallet.providerWalletId,
      providerAddress: wallet.providerAddress,
      createdAt: wallet.createdAt.toISOString(),
      updatedAt: wallet.updatedAt.toISOString(),
    },
  })
})
