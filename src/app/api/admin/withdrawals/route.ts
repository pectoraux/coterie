import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { auditLog } from '@/lib/audit'
import { eventBus } from '@/lib/events/bus'
import type { PrismaTransaction } from '@/lib/events/bus'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await requirePermission('wallet.withdraw.approve')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const intents = await db.paymentIntent.findMany({
    where: {
      intentType: 'withdrawal',
      status: { in: ['reserved', 'validated'] },
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      user: { select: { id: true, name: true, email: true, handle: true } },
      withdrawal: { include: { wallet: true } },
    },
  })

  return NextResponse.json({
    items: intents.map((i) => ({
      id: i.id,
      userId: i.userId,
      amount: i.amount,
      currency: i.currency,
      status: i.status,
      fiatMethod: i.fiatMethod,
      createdAt: i.createdAt.toISOString(),
      user: i.user,
      withdrawal: i.withdrawal
        ? {
            id: i.withdrawal.id,
            tokenAmount: i.withdrawal.tokenAmount,
            fiatCurrency: i.withdrawal.fiatCurrency,
            fiatMethod: i.withdrawal.fiatMethod,
            walletId: i.withdrawal.walletId,
            providerPayoutId: i.withdrawal.providerPayoutId,
          }
        : null,
    })),
  })
}

export async function PATCH(req: Request) {
  let actor
  try {
    actor = await requirePermission('wallet.withdraw.approve')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const body = await req.json().catch(() => ({}))
  const { id, action } = body as { id?: string; action?: 'approve' | 'reject' }
  if (!id || !action) {
    return NextResponse.json({ error: 'id and action are required' }, { status: 400 })
  }

  try {
    const result = await db.$transaction(async (tx: PrismaTransaction) => {
      const intent = await tx.paymentIntent.findUnique({
        where: { id },
        include: { withdrawal: { include: { wallet: true } } },
      })
      if (!intent) throw new AuthError(404, 'Payment intent not found.')
      if (intent.intentType !== 'withdrawal') {
        throw new AuthError(400, 'Intent is not a withdrawal.')
      }
      if (!['reserved', 'validated'].includes(intent.status)) {
        throw new AuthError(409, `Intent is in state ${intent.status}; cannot ${action}.`)
      }
      if (!intent.withdrawal) {
        throw new AuthError(500, 'Withdrawal sub-intent missing.')
      }
      const wallet = intent.withdrawal.wallet

      let newStatus: string
      let outcome: string
      let reason: string | null = null

      if (action === 'approve') {
        // Finalize the withdrawal: debit locked balance, mark finalized.
        if (wallet.lockedBalance < intent.amount) {
          throw new AuthError(
            409,
            `Locked balance (${wallet.lockedBalance}) is less than withdrawal amount (${intent.amount}).`,
          )
        }
        const newLocked = wallet.lockedBalance - intent.amount
        const newBalance = wallet.balance
        await tx.wallet.update({
          where: { id: wallet.id },
          data: { lockedBalance: newLocked },
        })
        // Denormalized user.twinBalance is unaffected (locked was already
        // removed from free balance at reserve time).
        await tx.user.update({
          where: { id: intent.userId },
          data: { twinBalance: newBalance },
        })
        await tx.ledgerEntry.create({
          data: {
            walletId: wallet.id,
            entryType: 'debit',
            amount: intent.amount,
            currency: intent.currency,
            refType: 'withdrawal',
            refId: intent.id,
            intentId: intent.id,
            balanceAfter: newBalance,
            memo: 'Withdrawal finalized by admin',
          },
        })
        await tx.walletTransaction.updateMany({
          where: { intentId: intent.id },
          data: { status: 'completed' },
        })
        await tx.withdrawalIntent.update({
          where: { paymentIntentId: intent.id },
          data: { status: 'completed' },
        })
        newStatus = 'finalized'
        outcome = 'approved'
        await eventBus.append(tx, {
          eventType: 'WithdrawalCompleted',
          aggregateType: 'Wallet',
          aggregateId: wallet.id,
          actorId: actor.id,
          payload: {
            intentId: intent.id,
            userId: intent.userId,
            amount: intent.amount,
            currency: intent.currency,
            approvedBy: actor.id,
          },
        })
      } else {
        // Reject: rollback — move funds back from locked → free.
        const newLocked = Math.max(0, wallet.lockedBalance - intent.amount)
        const newBalance = wallet.balance + intent.amount
        await tx.wallet.update({
          where: { id: wallet.id },
          data: { lockedBalance: newLocked, balance: newBalance },
        })
        await tx.user.update({
          where: { id: intent.userId },
          data: { twinBalance: newBalance },
        })
        await tx.ledgerEntry.create({
          data: {
            walletId: wallet.id,
            entryType: 'credit',
            amount: intent.amount,
            currency: intent.currency,
            refType: 'refund',
            refId: intent.id,
            intentId: intent.id,
            balanceAfter: newBalance,
            memo: 'Withdrawal rejected — funds returned to free balance',
          },
        })
        await tx.walletTransaction.updateMany({
          where: { intentId: intent.id },
          data: { status: 'rolled_back' },
        })
        await tx.withdrawalIntent.update({
          where: { paymentIntentId: intent.id },
          data: { status: 'rolled_back' },
        })
        newStatus = 'rolled_back'
        outcome = 'rejected'
        reason = 'Withdrawal rejected by admin'
      }

      await tx.paymentIntent.update({
        where: { id: intent.id },
        data: {
          status: newStatus,
          failureReason: action === 'reject' ? reason : null,
        },
      })

      await auditLog({
        action: action === 'approve' ? 'wallet.withdraw.approve' : 'wallet.withdraw.reject',
        entityType: 'PaymentIntent',
        entityId: intent.id,
        actorId: actor.id,
        before: { status: intent.status, amount: intent.amount },
        after: { status: newStatus, outcome },
        reason,
        tx,
      })

      return { id: intent.id, status: newStatus, outcome }
    })

    return NextResponse.json(result)
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Operation failed' },
      { status },
    )
  }
}
