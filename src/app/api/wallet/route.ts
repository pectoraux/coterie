import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  requireUser,
  requirePermission,
  AuthError,
} from '@/lib/auth/session'
import { walletService } from '@/lib/payment/wallet-service'
import { newIdempotencyKey, newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const [config, balance, pendingAgg, walletRow] = await Promise.all([
      db.appConfig.findUnique({ where: { id: 'singleton' } }),
      walletService.getBalance(me.id, 'tUSD'),
      db.walletTransaction.aggregate({
        where: { userId: me.id, type: 'payout', status: 'pending' },
        _sum: { amount: true },
      }),
      db.wallet.findUnique({
        where: { userId_currency: { userId: me.id, currency: 'tUSD' } },
      }),
    ])

    const user = await db.user.findUnique({ where: { id: me.id } })
    // Keep the denormalized twinBalance in sync with the wallet.
    if (user && Math.abs((user.twinBalance ?? 0) - balance.balance) > 0.001) {
      await db.user.update({
        where: { id: me.id },
        data: { twinBalance: balance.balance },
      })
    }

    const wallet = {
      balance: balance.balance,
      currency: balance.currency,
      walletAddress: user?.walletAddress || walletRow?.providerAddress || '',
      pendingPayout: pendingAgg._sum.amount || 0,
      lockedReserve: balance.lockedBalance,
    }
    return NextResponse.json({ wallet, config })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/wallet]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

// Deposit or withdraw — drives the real wallet-service intent pipeline.
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const body = await req.json()
    const {
      action,
      amount,
      method = 'stripe',
    } = body as {
      action: 'deposit' | 'withdraw'
      amount: number
      method?: string
    }

    if (!amount || amount <= 0) {
      return NextResponse.json(
        { error: 'Invalid amount', requestId },
        { status: 400 },
      )
    }

    const steps = ['reserved', 'validated', 'transferring', 'confirmed', 'finalized']
    const idempotencyKey = newIdempotencyKey(`wallet_${action}`)
    const me =
      action === 'deposit'
        ? await requirePermission('wallet.deposit')
        : await requirePermission('wallet.withdraw')

    // Ensure the wallet is provisioned (creates a row + provider linkage).
    await walletService.ensureWallet(me.id, 'tUSD')

    if (action === 'deposit') {
      const result = await walletService.deposit(
        me.id,
        amount,
        'tUSD',
        method,
        idempotencyKey,
        me.id,
      )
      // Sync denormalized twinBalance.
      await db.user.update({
        where: { id: me.id },
        data: { twinBalance: result.balanceAfter },
      })
      return NextResponse.json({
        ok: true,
        intentId: result.intentId,
        hostedUrl: result.hostedUrl,
        status: result.status,
        steps,
        amount,
      })
    } else if (action === 'withdraw') {
      const result = await walletService.withdraw(
        me.id,
        amount,
        'tUSD',
        method,
        idempotencyKey,
        me.id,
      )
      await db.user.update({
        where: { id: me.id },
        data: { twinBalance: result.balanceAfter },
      })
      return NextResponse.json({
        ok: true,
        intentId: result.intentId,
        status: result.status,
        steps,
        amount,
      })
    }
    return NextResponse.json(
      { error: 'Unknown action', requestId },
      { status: 400 },
    )
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    // Surface payment errors (e.g. InsufficientFundsError) with their message.
    const msg = err instanceof Error ? err.message : 'Internal error'
    console.error('[POST /api/wallet]', err)
    return NextResponse.json(
      { error: msg, requestId },
      { status: 500 },
    )
  }
}
