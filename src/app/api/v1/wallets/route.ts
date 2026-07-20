/**
 * GET  /api/v1/wallets          — list the developer's wallets.
 * POST /api/v1/wallets          — create (or return existing) wallet for a currency.
 *
 * Auth: Bearer API key with `wallets` scope (read for GET, `wallets:write`
 * is also accepted for POST). The developer's underlying Coterie user owns
 * the wallet.
 *
 * Server-only.
 */

import { withApiKey } from '@/lib/api/api-key-auth'
import { walletService } from '@/lib/payment/wallet-service'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

export const GET = withApiKey(['wallets', 'read'], async (auth) => {
  // Return every wallet the developer's user owns.
  const wallets = await db.wallet.findMany({
    where: { userId: auth.userId },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      currency: true,
      balance: true,
      lockedBalance: true,
      createdAt: true,
      updatedAt: true,
    },
  })
  return Response.json({
    wallets: wallets.map((w) => ({
      ...w,
      totalBalance: w.balance + w.lockedBalance,
      createdAt: w.createdAt.toISOString(),
      updatedAt: w.updatedAt.toISOString(),
    })),
  })
})

interface CreateBody {
  currency?: string
}

export const POST = withApiKey(['wallets', 'wallets:write'], async (auth, req) => {
  const body = (await req.json().catch(() => ({}))) as CreateBody
  const currency = body.currency?.trim() || 'tUSD'
  if (currency.length < 2 || currency.length > 8) {
    return Response.json(
      { error: 'currency must be 2–8 chars.' },
      { status: 400 },
    )
  }
  const wallet = await walletService.ensureWallet(auth.userId, currency)
  return Response.json(
    {
      wallet: {
        id: wallet.id,
        userId: wallet.userId,
        currency: wallet.currency,
        balance: wallet.balance,
        lockedBalance: wallet.lockedBalance,
        totalBalance: wallet.balance + wallet.lockedBalance,
        providerWalletId: wallet.providerWalletId,
        providerAddress: wallet.providerAddress,
        createdAt: wallet.createdAt.toISOString(),
        updatedAt: wallet.updatedAt.toISOString(),
      },
    },
    { status: 201 },
  )
})
