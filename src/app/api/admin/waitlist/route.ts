import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { auditLog } from '@/lib/audit'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

/**
 * GET /api/admin/waitlist
 * Lists all waitlist entries. Admin-only.
 *
 * Query: ?status=pending|approved|rejected (optional filter)
 */
export async function GET(req: Request) {
  const requestId = newRequestId()
  try {
    await requirePermission('admin.users.manage')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  try {
    const url = new URL(req.url)
    const statusFilter = url.searchParams.get('status') || undefined

    const entries = await db.waitlist.findMany({
      where: statusFilter ? { status: statusFilter } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true,
        email: true,
        name: true,
        handle: true,
        status: true,
        notes: true,
        createdAt: true,
        updatedAt: true,
        invitedAt: true,
        reviewedBy: true,
        createdUserId: true,
      },
    })

    return NextResponse.json({ entries, requestId })
  } catch (err) {
    console.error('[GET /api/admin/waitlist]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

/**
 * POST /api/admin/waitlist
 * Approves a waitlist entry — creates a full User account with wallet,
 * account, and verification badges. The user can then sign in immediately.
 *
 * Body: { waitlistId, role? }  (role defaults to 'USER')
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  let me
  try {
    me = await requirePermission('admin.users.manage')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  try {
    const body = await req.json().catch(() => ({}))
    const { waitlistId, role } = body as { waitlistId?: string; role?: string }

    if (!waitlistId) {
      return NextResponse.json(
        { error: 'waitlistId is required', requestId },
        { status: 400 },
      )
    }

    const entry = await db.waitlist.findUnique({ where: { id: waitlistId } })
    if (!entry) {
      return NextResponse.json(
        { error: 'Waitlist entry not found', requestId },
        { status: 404 },
      )
    }

    if (entry.status === 'approved') {
      return NextResponse.json(
        { error: 'Already approved', requestId },
        { status: 409 },
      )
    }

    // Check if user already exists
    const existingUser = await db.user.findUnique({ where: { email: entry.email } })
    if (existingUser) {
      // Link the waitlist entry to the existing user
      await db.waitlist.update({
        where: { id: waitlistId },
        data: {
          status: 'approved',
          reviewedBy: me.id,
          invitedAt: new Date(),
          createdUserId: existingUser.id,
        },
      })
      return NextResponse.json({
        ok: true,
        message: 'User already existed — waitlist entry linked.',
        userId: existingUser.id,
        requestId,
      })
    }

    // Generate a unique handle (the waitlist handle might have been taken since)
    let handle = entry.handle
    let n = 0
    while (await db.user.findUnique({ where: { handle } })) {
      n += 1
      handle = `${entry.handle}${n}`
    }

    // Create the user account with wallet
    const userRole = (role || 'USER') as 'USER' | 'VERIFIED_USER'
    const user = await db.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: entry.email,
          name: entry.name,
          handle,
          passwordHash: entry.passwordHash,
          role: userRole,
          status: 'active',
          isOnboarded: false,
          walletAddress: entry.walletAddress || ('0x' + randomBytesHex(20)),
        },
      })

      await tx.account.create({
        data: {
          userId: created.id,
          provider: 'credentials',
          providerAccountId: created.id,
        },
      })

      await tx.wallet.create({
        data: {
          userId: created.id,
          currency: 'tUSD',
          balance: 0,
          lockedBalance: 0,
        },
      })

      // Update waitlist entry
      await tx.waitlist.update({
        where: { id: waitlistId },
        data: {
          status: 'approved',
          reviewedBy: me.id,
          invitedAt: new Date(),
          createdUserId: created.id,
        },
      })

      return created
    })

    await auditLog({
      action: 'waitlist.approve',
      entityType: 'Waitlist',
      entityId: waitlistId,
      actorId: me.id,
      outcome: 'success',
      reason: `Approved ${entry.email} — created user ${user.id}`,
    })

    return NextResponse.json({
      ok: true,
      message: `Account created for ${entry.email}. They can now sign in.`,
      userId: user.id,
      email: entry.email,
      requestId,
    })
  } catch (err) {
    console.error('[POST /api/admin/waitlist]', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Internal error', requestId },
      { status: 500 },
    )
  }
}

/**
 * DELETE /api/admin/waitlist
 * Rejects a waitlist entry.
 *
 * Body: { waitlistId, reason? }
 */
export async function DELETE(req: Request) {
  const requestId = newRequestId()
  let me
  try {
    me = await requirePermission('admin.users.manage')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden', requestId },
      { status },
    )
  }

  try {
    const body = await req.json().catch(() => ({}))
    const { waitlistId, reason } = body as { waitlistId?: string; reason?: string }

    if (!waitlistId) {
      return NextResponse.json(
        { error: 'waitlistId is required', requestId },
        { status: 400 },
      )
    }

    const entry = await db.waitlist.findUnique({ where: { id: waitlistId } })
    if (!entry) {
      return NextResponse.json(
        { error: 'Waitlist entry not found', requestId },
        { status: 404 },
      )
    }

    await db.waitlist.update({
      where: { id: waitlistId },
      data: {
        status: 'rejected',
        reviewedBy: me.id,
        notes: reason || null,
      },
    })

    await auditLog({
      action: 'waitlist.reject',
      entityType: 'Waitlist',
      entityId: waitlistId,
      actorId: me.id,
      outcome: 'success',
      reason: reason || `Rejected ${entry.email}`,
    })

    return NextResponse.json({ ok: true, requestId })
  } catch (err) {
    console.error('[DELETE /api/admin/waitlist]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

// Helper for random hex (avoiding import cycle)
function randomBytesHex(n: number): string {
  const chars = '0123456789abcdef'
  let result = ''
  for (let i = 0; i < n * 2; i++) {
    result += chars[Math.floor(Math.random() * 16)]
  }
  return result
}
