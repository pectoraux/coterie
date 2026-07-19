import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUser } from '@/lib/domain'
import type { Wallet } from '@/lib/types'

export const dynamic = 'force-dynamic'

export async function GET() {
  const me = await getCurrentUser()
  const config = await db.appConfig.findUnique({ where: { id: 'singleton' } })

  const pendingPayout = await db.transaction.aggregate({
    where: { userId: me.id, type: 'payout', status: 'pending' },
    _sum: { amount: true },
  })
  const lockedReserve = await db.transaction.aggregate({
    where: { userId: me.id, type: 'escrow' },
    _sum: { amount: true },
  })

  const wallet: Wallet = {
    balance: me.twinBalance,
    currency: me.tokenCurrency,
    walletAddress: me.walletAddress || '',
    pendingPayout: pendingPayout._sum.amount || 0,
    lockedReserve: (lockedReserve._sum.amount || 0) + 480, // demo: locked in escrow treasury
  }
  return NextResponse.json({ wallet, config })
}

// Deposit or withdraw — simulates the atomic intent pipeline
export async function POST(req: Request) {
  const me = await getCurrentUser()
  const body = await req.json()
  const { action, amount, method } = body // action: deposit | withdraw, method: stripe|paypal|flutterwave|paystack|momo|bank

  if (!amount || amount <= 0)
    return NextResponse.json({ error: 'Invalid amount' }, { status: 400 })

  const intentId = 'int_' + Math.random().toString(36).slice(2, 10)
  const steps = ['reserved', 'validated', 'transferring', 'confirmed', 'finalized']

  if (action === 'deposit') {
    // Mint twin tokens
    await db.transaction.create({
      data: {
        userId: me.id,
        type: 'deposit',
        amount,
        currency: me.tokenCurrency,
        status: 'completed',
        description: `${method || 'Deposit'} → treasury → mint ${me.tokenCurrency}`,
        intentId,
        blockchainHash: '0x' + Math.random().toString(16).slice(2, 34),
      },
    })
    await db.user.update({
      where: { id: me.id },
      data: { twinBalance: { increment: amount } },
    })
    return NextResponse.json({ ok: true, intentId, steps, amount })
  } else if (action === 'withdraw') {
    if (amount > me.twinBalance)
      return NextResponse.json({ error: 'Insufficient balance' }, { status: 400 })
    await db.transaction.create({
      data: {
        userId: me.id,
        type: 'withdraw',
        amount: -amount,
        currency: me.tokenCurrency,
        status: 'completed',
        description: `Burn ${me.tokenCurrency} → treasury releases fiat → ${method || 'bank'}`,
        intentId,
        blockchainHash: '0x' + Math.random().toString(16).slice(2, 34),
      },
    })
    await db.user.update({
      where: { id: me.id },
      data: { twinBalance: { decrement: amount } },
    })
    return NextResponse.json({ ok: true, intentId, steps, amount })
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
