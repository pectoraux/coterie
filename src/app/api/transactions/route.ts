import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getCurrentUserId } from '@/lib/domain'

export const dynamic = 'force-dynamic'

export async function GET() {
  const meId = await getCurrentUserId()
  const txs = await db.transaction.findMany({
    where: { userId: meId },
    orderBy: { createdAt: 'desc' },
  })
  return NextResponse.json({
    transactions: txs.map((t) => ({
      id: t.id,
      type: t.type,
      amount: t.amount,
      currency: t.currency,
      status: t.status,
      description: t.description,
      intentId: t.intentId,
      blockchainHash: t.blockchainHash,
      createdAt: t.createdAt.toISOString(),
    })),
  })
}
