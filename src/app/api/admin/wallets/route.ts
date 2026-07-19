import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requirePermission, AuthError } from '@/lib/auth/session'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await requirePermission('admin.audit.view')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const wallets = await db.wallet.findMany({
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: {
      user: { select: { id: true, name: true, email: true, handle: true, avatarUrl: true } },
    },
  })

  return NextResponse.json({
    items: wallets.map((w) => ({
      id: w.id,
      userId: w.userId,
      user: w.user,
      currency: w.currency,
      balance: w.balance,
      lockedBalance: w.lockedBalance,
      providerWalletId: w.providerWalletId,
      providerAddress: w.providerAddress,
      createdAt: w.createdAt.toISOString(),
      updatedAt: w.updatedAt.toISOString(),
    })),
  })
}
