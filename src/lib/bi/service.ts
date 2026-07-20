import { db } from '@/lib/db'

export async function computeDailySnapshot(date: Date = new Date()) {
  const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const dayEnd = new Date(dayStart.getTime() + 86400000)

  const [users, registrations, deposits, withdrawals, revenue, partnerships, meetings, applications, verifications] = await Promise.all([
    db.user.count(),
    db.user.count({ where: { createdAt: { gte: dayStart, lt: dayEnd } } }),
    db.walletTransaction.aggregate({ where: { type: 'deposit', createdAt: { gte: dayStart, lt: dayEnd } }, _sum: { amount: true }, _count: true }),
    db.walletTransaction.aggregate({ where: { type: 'withdraw', createdAt: { gte: dayStart, lt: dayEnd } }, _sum: { amount: true }, _count: true }),
    db.revenueEvent.aggregate({ where: { createdAt: { gte: dayStart, lt: dayEnd } }, _sum: { feeAmount: true }, _count: true }),
    db.partnership.count({ where: { active: true } }),
    db.meeting.count({ where: { state: 'verified', verifiedAt: { gte: dayStart, lt: dayEnd } } }),
    db.application.count({ where: { createdAt: { gte: dayStart, lt: dayEnd } } }),
    db.verificationBadge.count({ where: { status: 'verified', issuedAt: { gte: dayStart, lt: dayEnd } } }),
  ])

  const metrics = {
    date: dayStart.toISOString(),
    totalUsers: users,
    newRegistrations: registrations,
    deposits: { count: deposits._count, total: deposits._sum.amount || 0 },
    withdrawals: { count: withdrawals._count, total: withdrawals._sum.amount || 0 },
    revenue: { count: revenue._count, total: revenue._sum.feeAmount || 0 },
    activePartnerships: partnerships,
    verifiedMeetings: meetings,
    newApplications: applications,
    newVerifications: verifications,
  }

  return db.dailySnapshot.upsert({
    where: { date: dayStart },
    create: { date: dayStart, metrics: JSON.stringify(metrics) },
    update: { metrics: JSON.stringify(metrics) },
  })
}

export async function getSnapshots(from: Date, to: Date) {
  const snapshots = await db.dailySnapshot.findMany({
    where: { date: { gte: from, lte: to } },
    orderBy: { date: 'asc' },
  })
  return snapshots.map((s) => JSON.parse(s.metrics))
}

export async function getKPIs() {
  const [totalUsers, activeSubs, mrr, totalRevenue, activePartnerships, pendingApps, verifiedMeetings, merchants] = await Promise.all([
    db.user.count(),
    db.userSubscription.count({ where: { status: 'active' } }),
    db.userSubscription.aggregate({ where: { status: 'active' }, _sum: { } }),
    db.revenueEvent.aggregate({ _sum: { feeAmount: true } }),
    db.partnership.count({ where: { active: true } }),
    db.application.count({ where: { state: 'pending' } }),
    db.meeting.count({ where: { state: 'verified' } }),
    db.merchant.count({ where: { status: 'active' } }),
  ])
  return { totalUsers, activeSubs, totalRevenue: totalRevenue._sum.feeAmount || 0, activePartnerships, pendingApps, verifiedMeetings, merchants }
}

export async function exportData(type: 'users' | 'transactions' | 'revenue' | 'partnerships', format: 'csv' | 'json' = 'csv') {
  let data: unknown[]
  switch (type) {
    case 'users':
      data = await db.user.findMany({ select: { id: true, email: true, name: true, role: true, status: true, createdAt: true } })
      break
    case 'transactions':
      data = await db.walletTransaction.findMany({ select: { id: true, type: true, amount: true, currency: true, status: true, createdAt: true, userId: true } })
      break
    case 'revenue':
      data = await db.revenueEvent.findMany({ select: { id: true, type: true, grossAmount: true, feeAmount: true, netAmount: true, createdAt: true } })
      break
    case 'partnerships':
      data = await db.partnership.findMany({ select: { id: true, state: true, duration: true, slots: true, pricePerCycle: true, startDate: true, endDate: true } })
      break
  }
  if (format === 'json') return JSON.stringify(data, null, 2)
  // CSV
  if (data.length === 0) return ''
  const headers = Object.keys(data[0] as Record<string, unknown>)
  const rows = data.map((d) => headers.map((h) => JSON.stringify((d as Record<string, unknown>)[h] ?? '')).join(','))
  return [headers.join(','), ...rows].join('\n')
}
