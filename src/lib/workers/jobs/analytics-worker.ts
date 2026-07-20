/**
 * analytics-worker
 *
 * Aggregates daily platform metrics into the `AnalyticsSnapshot` table
 * (one row per UTC day, JSON `metrics` field). Runs every hour — the
 * `date` column is `@unique` so the worker upserts the current day on
 * every run, refining the metrics as the day progresses.
 *
 * Computed metrics:
 *   - registrations       — new users created today
 *   - applications        — applications submitted today
 *   - acceptedApplications — applications accepted today
 *   - acceptanceRate      — acceptedApplications / applications (0..1)
 *   - activePartnerships  — partnerships in `active` state right now
 *   - revenue             — sum of completed subscription / payout
 *                           WalletTransactions today
 *   - deposits            — count + sum of deposit intents completed today
 *   - withdrawals         — count + sum of withdrawal intents completed today
 *   - paymentFailures     — count of PaymentIntents moved to `failed` today
 *   - meetingCompletions  — meetings transitioned to `verified` today
 *   - lotteryParticipation — lottery tickets bought today
 *
 * Job type: `analytics.daily`.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { registerWorker } from '../registry'

interface AnalyticsDailyPayload {
  /** Override the date being computed (defaults to today, UTC). */
  date?: string // YYYY-MM-DD
}

function utcDay(date: Date): { start: Date; end: Date; key: string } {
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const end = new Date(start.getTime() + 86_400_000)
  const key = start.toISOString().slice(0, 10)
  return { start, end, key }
}

async function computeDailyMetrics(dayStart: Date, dayEnd: Date): Promise<Record<string, unknown>> {
  const [
    registrations,
    applications,
    acceptedApplications,
    activePartnerships,
    revenueAgg,
    deposits,
    depositsAgg,
    withdrawals,
    withdrawalsAgg,
    paymentFailures,
    meetingCompletions,
    lotteryParticipation,
    lotteryTicketsAgg,
  ] = await Promise.all([
    db.user.count({ where: { createdAt: { gte: dayStart, lt: dayEnd } } }),
    db.application.count({
      where: { submittedAt: { gte: dayStart, lt: dayEnd } },
    }),
    db.application.count({
      where: {
        decidedAt: { gte: dayStart, lt: dayEnd },
        state: 'accepted',
      },
    }),
    db.partnership.count({ where: { active: true, state: 'active' } }),
    db.walletTransaction.aggregate({
      where: {
        type: { in: ['subscription', 'payout'] },
        status: 'completed',
        createdAt: { gte: dayStart, lt: dayEnd },
      },
      _sum: { amount: true },
      _count: true,
    }),
    db.paymentIntent.count({
      where: {
        intentType: 'deposit',
        status: { in: ['confirmed', 'finalized'] },
        updatedAt: { gte: dayStart, lt: dayEnd },
      },
    }),
    db.paymentIntent.aggregate({
      where: {
        intentType: 'deposit',
        status: { in: ['confirmed', 'finalized'] },
        updatedAt: { gte: dayStart, lt: dayEnd },
      },
      _sum: { amount: true },
    }),
    db.paymentIntent.count({
      where: {
        intentType: 'withdrawal',
        status: { in: ['confirmed', 'finalized'] },
        updatedAt: { gte: dayStart, lt: dayEnd },
      },
    }),
    db.paymentIntent.aggregate({
      where: {
        intentType: 'withdrawal',
        status: { in: ['confirmed', 'finalized'] },
        updatedAt: { gte: dayStart, lt: dayEnd },
      },
      _sum: { amount: true },
    }),
    db.paymentIntent.count({
      where: {
        status: 'failed',
        updatedAt: { gte: dayStart, lt: dayEnd },
      },
    }),
    db.meeting.count({
      where: {
        state: 'verified',
        verifiedAt: { gte: dayStart, lt: dayEnd },
      },
    }),
    db.lotteryTicket.count({
      where: { createdAt: { gte: dayStart, lt: dayEnd } },
    }),
    db.lotteryTicket.aggregate({
      where: { createdAt: { gte: dayStart, lt: dayEnd } },
      _sum: { quantity: true },
    }),
  ])

  const acceptanceRate = applications > 0 ? acceptedApplications / applications : 0
  const revenue = revenueAgg._sum.amount ?? 0

  return {
    registrations,
    applications,
    acceptedApplications,
    acceptanceRate: Math.round(acceptanceRate * 10000) / 10000,
    activePartnerships,
    revenue,
    revenueTransactions: revenueAgg._count,
    deposits: {
      count: deposits,
      amount: depositsAgg._sum.amount ?? 0,
    },
    withdrawals: {
      count: withdrawals,
      amount: withdrawalsAgg._sum.amount ?? 0,
    },
    paymentFailures,
    meetingCompletions,
    lotteryParticipation: {
      tickets: lotteryParticipation,
      totalQuantity: lotteryTicketsAgg._sum.quantity ?? 0,
    },
  }
}

async function runAnalytics(payload: AnalyticsDailyPayload): Promise<void> {
  const ref = payload.date ? new Date(payload.date) : new Date()
  const { start, end, key } = utcDay(ref)

  const metrics = await computeDailyMetrics(start, end)

  // Upsert by date — re-running the worker for the same day refines the
  // snapshot as the day progresses.
  await db.analyticsSnapshot.upsert({
    where: { date: start },
    create: {
      date: start,
      metrics: JSON.stringify(metrics),
    },
    update: {
      metrics: JSON.stringify(metrics),
    },
  })

  auditLog({
    action: 'analytics.daily.computed',
    entityType: 'AnalyticsSnapshot',
    entityId: key,
    actorId: null,
    outcome: 'success',
    after: { date: key, metrics },
  }).catch(() => {
    /* swallow */
  })
}

registerWorker('analytics.daily', async (payload, meta) => {
  await runAnalytics((payload as AnalyticsDailyPayload) ?? {})
  await meta.progress(100)
})
