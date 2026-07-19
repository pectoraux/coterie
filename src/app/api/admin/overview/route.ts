import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requirePermission, AuthError } from '@/lib/auth/session'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    // Super admins / admins / finance / support all get a read-only overview.
    await requirePermission('admin.audit.view')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const [
    totalUsers,
    activePartnerships,
    pendingWithdrawals,
    pendingVerifications,
    openApplications,
    monthlyVolume,
    recentAudit,
  ] = await Promise.all([
    db.user.count(),
    db.partnership.count({ where: { active: true } }),
    db.paymentIntent.count({
      where: {
        intentType: 'withdrawal',
        status: { in: ['reserved', 'validated'] },
      },
    }),
    db.verificationRequest.count({
      where: { state: { in: ['requested', 'scheduled', 'in_progress'] } },
    }),
    db.application.count({
      where: { state: { in: ['submitted', 'negotiating'] } },
    }),
    db.walletTransaction.aggregate({
      where: {
        type: { in: ['deposit', 'withdraw', 'subscription', 'payout'] },
        createdAt: { gte: new Date(Date.now() - 30 * 86400_000) },
      },
      _sum: { amount: true },
    }),
    db.auditLog.findMany({
      take: 20,
      orderBy: { createdAt: 'desc' },
      include: { relations: true },
    }),
  ])

  return NextResponse.json({
    kpis: {
      totalUsers,
      activePartnerships,
      monthlyVolume: monthlyVolume._sum.amount ?? 0,
      pendingWithdrawals,
      pendingVerifications,
      openApplications,
    },
    audit: recentAudit.map((r) => ({
      id: r.id,
      actorId: r.actorId,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      outcome: r.outcome,
      reason: r.reason,
      ip: r.ip,
      createdAt: r.createdAt.toISOString(),
    })),
  })
}
