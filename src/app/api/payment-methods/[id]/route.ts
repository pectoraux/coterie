/**
 * Saved payment method detail API — delete + set-as-default.
 *
 * Routes:
 *   DELETE  /api/payment-methods/{id}   — remove a saved payment method
 *                                         (mobile money / bank account /
 *                                         saved card). Idempotent — a
 *                                         second DELETE returns 404.
 *   PATCH   /api/payment-methods/{id}   — update a saved payment method.
 *                                         Currently only `isDefault` is
 *                                         supported (toggles the default
 *                                         flag, atomically clearing any
 *                                         other default of the same rail
 *                                         for the user).
 *
 * Auth: requires a signed-in user (any role). The `{id}` MUST belong to
 * the current user — attempting to delete/patch another user's method
 * returns 404 (not 403, to avoid leaking existence).
 *
 * Server-only. Uses Prisma.
 */

import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, AuthError } from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Resolve `{id}` to a typed payment method owned by `userId`.
 *
 * Returns `{ kind: 'mobile_money' | 'bank_account' | 'card', row: ... }`
 * on success, or `null` if the id doesn't exist OR doesn't belong to the
 * user. Both cases map to 404 in the route handler.
 *
 * We try each table in turn (mobile money → bank → card). The id column
 * is a CUID, globally unique across the three tables by virtue of the
 * CUID collision resistance (1 in 10^15), so the first hit wins.
 */
async function resolveMethod(
  id: string,
  userId: string,
): Promise<
  | {
      kind: 'mobile_money' | 'bank_account' | 'card'
      // The Prisma row payload — typed loosely because each table has a
      // different shape and we only need the id + isDefault for the
      // operations below.
      row: { id: string; userId: string; isDefault: boolean }
    }
  | null
> {
  const mm = await db.mobileMoneyAccount.findUnique({
    where: { id },
    select: { id: true, userId: true, isDefault: true },
  })
  if (mm && mm.userId === userId) {
    return { kind: 'mobile_money', row: mm }
  }
  const bank = await db.bankAccount.findUnique({
    where: { id },
    select: { id: true, userId: true, isDefault: true },
  })
  if (bank && bank.userId === userId) {
    return { kind: 'bank_account', row: bank }
  }
  const card = await db.savedCard.findUnique({
    where: { id },
    select: { id: true, userId: true, isDefault: true },
  })
  if (card && card.userId === userId) {
    return { kind: 'card', row: card }
  }
  return null
}

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/payment-methods/{id}
// ─────────────────────────────────────────────────────────────────────────────

export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const { id } = await ctx.params

    const method = await resolveMethod(id, me.id)
    if (!method) {
      return NextResponse.json(
        { error: 'Payment method not found.', requestId },
        { status: 404 },
      )
    }

    // Delete in a tx so we can atomically promote a sibling to default if
    // the deleted row was the default. This keeps the user always having
    // exactly one default per rail (when they have ≥1 method of that rail).
    await db.$transaction(async (tx) => {
      const wasDefault = method.row.isDefault
      if (method.kind === 'mobile_money') {
        await tx.mobileMoneyAccount.delete({ where: { id } })
        if (wasDefault) {
          // Promote the next-oldest mobile money account.
          const next = await tx.mobileMoneyAccount.findFirst({
            where: { userId: me.id },
            orderBy: { createdAt: 'asc' },
            select: { id: true },
          })
          if (next) {
            await tx.mobileMoneyAccount.update({
              where: { id: next.id },
              data: { isDefault: true },
            })
          }
        }
      } else if (method.kind === 'bank_account') {
        await tx.bankAccount.delete({ where: { id } })
        if (wasDefault) {
          const next = await tx.bankAccount.findFirst({
            where: { userId: me.id },
            orderBy: { createdAt: 'asc' },
            select: { id: true },
          })
          if (next) {
            await tx.bankAccount.update({
              where: { id: next.id },
              data: { isDefault: true },
            })
          }
        }
      } else {
        await tx.savedCard.delete({ where: { id } })
        if (wasDefault) {
          const next = await tx.savedCard.findFirst({
            where: { userId: me.id },
            orderBy: { createdAt: 'asc' },
            select: { id: true },
          })
          if (next) {
            await tx.savedCard.update({
              where: { id: next.id },
              data: { isDefault: true },
            })
          }
        }
      }
    })

    return NextResponse.json({ ok: true, requestId, deleted: id })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[DELETE /api/payment-methods/:id]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/payment-methods/{id}
// ─────────────────────────────────────────────────────────────────────────────

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const { id } = await ctx.params
    const body = (await req.json()) as {
      isDefault?: boolean
    }

    // Currently only `isDefault` is supported. Future fields (verified,
    // accountName, etc.) will be added here.
    if (body.isDefault === undefined) {
      return NextResponse.json(
        {
          error: "PATCH body must include at least one of: 'isDefault'.",
          requestId,
        },
        { status: 400 },
      )
    }

    const method = await resolveMethod(id, me.id)
    if (!method) {
      return NextResponse.json(
        { error: 'Payment method not found.', requestId },
        { status: 404 },
      )
    }

    const wantDefault = Boolean(body.isDefault)

    // Set-as-default is a cross-row operation: clear the existing default
    // of the same rail, then set the target. Do it in one tx.
    if (wantDefault) {
      await db.$transaction(async (tx) => {
        if (method.kind === 'mobile_money') {
          await tx.mobileMoneyAccount.updateMany({
            where: { userId: me.id, isDefault: true },
            data: { isDefault: false },
          })
          await tx.mobileMoneyAccount.update({
            where: { id },
            data: { isDefault: true },
          })
        } else if (method.kind === 'bank_account') {
          await tx.bankAccount.updateMany({
            where: { userId: me.id, isDefault: true },
            data: { isDefault: false },
          })
          await tx.bankAccount.update({
            where: { id },
            data: { isDefault: true },
          })
        } else {
          await tx.savedCard.updateMany({
            where: { userId: me.id, isDefault: true },
            data: { isDefault: false },
          })
          await tx.savedCard.update({
            where: { id },
            data: { isDefault: true },
          })
        }
      })
    } else {
      // Clearing default — just set isDefault=false on the target.
      if (method.kind === 'mobile_money') {
        await db.mobileMoneyAccount.update({
          where: { id },
          data: { isDefault: false },
        })
      } else if (method.kind === 'bank_account') {
        await db.bankAccount.update({
          where: { id },
          data: { isDefault: false },
        })
      } else {
        await db.savedCard.update({
          where: { id },
          data: { isDefault: false },
        })
      }
    }

    return NextResponse.json({
      ok: true,
      requestId,
      id,
      isDefault: wantDefault,
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[PATCH /api/payment-methods/:id]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
