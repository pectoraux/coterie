/**
 * Subscription service (L12 — Revenue Activation).
 *
 * Manages user subscription lifecycle: subscribe / cancel / upgrade /
 * downgrade / getCurrentPlan / checkFeatureAccess.
 *
 * Server-only. Uses `import { db } from '@/lib/db'` + `import { auditLog } from '@/lib/audit'`.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { recordRevenueEvent } from './fee-service'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type SubscriptionPeriod = 'monthly' | 'yearly'
export type SubscriptionStatus = 'active' | 'cancelled' | 'expired' | 'past_due'

export interface PlanFeatures {
  aiAgents?: boolean
  apiAccess?: boolean
  analytics?: boolean
  higherLimits?: boolean
  prioritySupport?: boolean
  whiteLabel?: boolean
  [key: string]: boolean | undefined
}

export interface PlanLimits {
  maxPartnerships?: number
  maxApiCalls?: number // per month
  maxUsers?: number
  maxWebhooks?: number
  [key: string]: number | undefined
}

export interface PlanDTO {
  id: string
  name: string
  displayName: string
  description: string | null
  priceMonthly: number
  priceYearly: number
  currency: string
  features: PlanFeatures
  limits: PlanLimits
  active: boolean
  createdAt: string
  updatedAt: string
}

export interface UserSubscriptionDTO {
  id: string
  userId: string
  planId: string
  plan: PlanDTO
  status: SubscriptionStatus
  period: SubscriptionPeriod
  currentPeriodStart: string
  currentPeriodEnd: string
  cancelAtPeriodEnd: boolean
  paymentIntentId: string | null
  createdAt: string
  updatedAt: string
}

// ─────────────────────────────────────────────────────────────────────────────
// DTO helpers
// ─────────────────────────────────────────────────────────────────────────────

interface PlanRow {
  id: string
  name: string
  displayName: string
  description: string | null
  priceMonthly: number
  priceYearly: number
  currency: string
  features: string
  limits: string
  active: boolean
  createdAt: Date
  updatedAt: Date
}

function toPlanDTO(p: PlanRow): PlanDTO {
  let features: PlanFeatures = {}
  let limits: PlanLimits = {}
  try {
    features = JSON.parse(p.features) as PlanFeatures
  } catch {
    features = {}
  }
  try {
    limits = JSON.parse(p.limits) as PlanLimits
  } catch {
    limits = {}
  }
  return {
    id: p.id,
    name: p.name,
    displayName: p.displayName,
    description: p.description,
    priceMonthly: p.priceMonthly,
    priceYearly: p.priceYearly,
    currency: p.currency,
    features,
    limits,
    active: p.active,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  }
}

interface SubscriptionRow {
  id: string
  userId: string
  planId: string
  status: string
  period: string
  currentPeriodStart: Date
  currentPeriodEnd: Date
  cancelAtPeriodEnd: boolean
  paymentIntentId: string | null
  createdAt: Date
  updatedAt: Date
  plan: PlanRow
}

function toSubscriptionDTO(s: SubscriptionRow): UserSubscriptionDTO {
  return {
    id: s.id,
    userId: s.userId,
    planId: s.planId,
    plan: toPlanDTO(s.plan),
    status: s.status as SubscriptionStatus,
    period: s.period as SubscriptionPeriod,
    currentPeriodStart: s.currentPeriodStart.toISOString(),
    currentPeriodEnd: s.currentPeriodEnd.toISOString(),
    cancelAtPeriodEnd: s.cancelAtPeriodEnd,
    paymentIntentId: s.paymentIntentId,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Period helpers
// ─────────────────────────────────────────────────────────────────────────────

function periodEnd(start: Date, period: SubscriptionPeriod): Date {
  const end = new Date(start.getTime())
  if (period === 'monthly') {
    end.setMonth(end.getMonth() + 1)
  } else {
    end.setFullYear(end.getFullYear() + 1)
  }
  return end
}

// ─────────────────────────────────────────────────────────────────────────────
// getPlan helpers
// ─────────────────────────────────────────────────────────────────────────────

export async function getPlanByName(name: string): Promise<PlanDTO | null> {
  const p = await db.subscriptionPlan.findUnique({ where: { name } })
  return p ? toPlanDTO(p) : null
}

export async function getPlanById(id: string): Promise<PlanDTO | null> {
  const p = await db.subscriptionPlan.findUnique({ where: { id } })
  return p ? toPlanDTO(p) : null
}

export async function listPlans(opts: { includeInactive?: boolean } = {}): Promise<PlanDTO[]> {
  const rows = await db.subscriptionPlan.findMany({
    where: opts.includeInactive ? undefined : { active: true },
    orderBy: [{ priceMonthly: 'asc' }, { name: 'asc' }],
  })
  return rows.map(toPlanDTO)
}

// ─────────────────────────────────────────────────────────────────────────────
// getCurrentPlan — the user's current active subscription, or the free plan.
// ─────────────────────────────────────────────────────────────────────────────

export async function getCurrentPlan(userId: string): Promise<{
  subscription: UserSubscriptionDTO | null
  plan: PlanDTO
}> {
  const sub = await db.userSubscription.findFirst({
    where: { userId, status: 'active' },
    include: { plan: true },
    orderBy: { createdAt: 'desc' },
  })
  if (sub) {
    // Auto-expire check.
    if (sub.currentPeriodEnd.getTime() < Date.now()) {
      await db.userSubscription.update({
        where: { id: sub.id },
        data: { status: 'expired' },
      })
      const free = await getPlanByName('free')
      if (free) return { subscription: null, plan: free }
    }
    return { subscription: toSubscriptionDTO(sub as SubscriptionRow), plan: toPlanDTO(sub.plan) }
  }
  const free = await getPlanByName('free')
  if (!free) {
    throw new Error('No "free" plan is configured. Run the seed.')
  }
  return { subscription: null, plan: free }
}

// ─────────────────────────────────────────────────────────────────────────────
// subscribe — start a new subscription (or replace an existing active one).
// ─────────────────────────────────────────────────────────────────────────────

export interface SubscribeInput {
  userId: string
  planId: string
  period: SubscriptionPeriod
  paymentIntentId?: string
}

export async function subscribe(input: SubscribeInput): Promise<UserSubscriptionDTO> {
  const plan = await db.subscriptionPlan.findUnique({ where: { id: input.planId } })
  if (!plan) throw new Error('Plan not found.')
  if (!plan.active) throw new Error('Plan is not active.')

  // Cancel any existing active subscription for this user.
  const existing = await db.userSubscription.findFirst({
    where: { userId: input.userId, status: 'active' },
  })
  const start = new Date()
  const end = periodEnd(start, input.period)

  const result = await db.$transaction(async (tx) => {
    if (existing) {
      await tx.userSubscription.update({
        where: { id: existing.id },
        data: { status: 'cancelled', cancelAtPeriodEnd: true },
      })
    }
    const created = await tx.userSubscription.create({
      data: {
        userId: input.userId,
        planId: plan.id,
        status: 'active',
        period: input.period,
        currentPeriodStart: start,
        currentPeriodEnd: end,
        cancelAtPeriodEnd: false,
        paymentIntentId: input.paymentIntentId ?? null,
      },
      include: { plan: true },
    })
    return created
  })

  // Record revenue OUTSIDE the transaction — recordRevenueEvent opens its own
  // connection and we don't want to hold the subscribe transaction open while
  // the analytics row is written. Best-effort; never blocks the subscription.
  const price = input.period === 'monthly' ? plan.priceMonthly : plan.priceYearly
  if (price > 0) {
    await recordRevenueEvent({
      userId: input.userId,
      type: 'subscription',
      grossAmount: price,
      feeAmount: 0,
      netAmount: price,
      currency: plan.currency,
      paymentIntentId: input.paymentIntentId ?? null,
    })
  }

  await auditLog({
    action: 'subscription.subscribe',
    entityType: 'UserSubscription',
    entityId: result.id,
    actorId: input.userId,
    after: {
      planId: plan.id,
      planName: plan.name,
      period: input.period,
      currentPeriodEnd: end.toISOString(),
    },
  })

  return toSubscriptionDTO(result as SubscriptionRow)
}

// ─────────────────────────────────────────────────────────────────────────────
// cancel — mark the active subscription as cancel-at-period-end.
// ─────────────────────────────────────────────────────────────────────────────

export async function cancel(userId: string): Promise<UserSubscriptionDTO | null> {
  const sub = await db.userSubscription.findFirst({
    where: { userId, status: 'active' },
    include: { plan: true },
  })
  if (!sub) return null
  const updated = await db.userSubscription.update({
    where: { id: sub.id },
    data: { cancelAtPeriodEnd: true },
    include: { plan: true },
  })
  await auditLog({
    action: 'subscription.cancel',
    entityType: 'UserSubscription',
    entityId: sub.id,
    actorId: userId,
    before: { cancelAtPeriodEnd: false },
    after: { cancelAtPeriodEnd: true, currentPeriodEnd: sub.currentPeriodEnd.toISOString() },
  })
  return toSubscriptionDTO(updated as SubscriptionRow)
}

// ─────────────────────────────────────────────────────────────────────────────
// upgrade — switch to a higher-tier plan immediately.
// ─────────────────────────────────────────────────────────────────────────────

export async function upgrade(
  userId: string,
  newPlanId: string,
): Promise<UserSubscriptionDTO> {
  const newPlan = await db.subscriptionPlan.findUnique({ where: { id: newPlanId } })
  if (!newPlan) throw new Error('Plan not found.')
  if (!newPlan.active) throw new Error('Plan is not active.')

  const current = await getCurrentPlan(userId)
  if (current.plan.id === newPlan.id) {
    throw new Error('You are already on this plan.')
  }
  if (newPlan.priceMonthly < current.plan.priceMonthly) {
    throw new Error(
      'New plan has a lower price — use downgrade() instead of upgrade().',
    )
  }

  return subscribe({
    userId,
    planId: newPlanId,
    period: current.subscription?.period ?? 'monthly',
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// downgrade — switch to a lower-tier plan at period end.
// ─────────────────────────────────────────────────────────────────────────────

export async function downgrade(
  userId: string,
  newPlanId: string,
): Promise<UserSubscriptionDTO> {
  const newPlan = await db.subscriptionPlan.findUnique({ where: { id: newPlanId } })
  if (!newPlan) throw new Error('Plan not found.')
  if (!newPlan.active) throw new Error('Plan is not active.')

  const current = await getCurrentPlan(userId)
  if (current.plan.id === newPlan.id) {
    throw new Error('You are already on this plan.')
  }
  if (newPlan.priceMonthly > current.plan.priceMonthly) {
    throw new Error(
      'New plan has a higher price — use upgrade() instead of downgrade().',
    )
  }

  const sub = await db.userSubscription.findFirst({
    where: { userId, status: 'active' },
    include: { plan: true },
  })
  if (!sub) {
    // Free user downgrading to another free / cheaper plan — just subscribe.
    return subscribe({ userId, planId: newPlanId, period: 'monthly' })
  }

  // Mark cancel-at-period-end + record the pending downgrade in the audit log.
  const updated = await db.userSubscription.update({
    where: { id: sub.id },
    data: { cancelAtPeriodEnd: true },
    include: { plan: true },
  })

  await auditLog({
    action: 'subscription.downgrade',
    entityType: 'UserSubscription',
    entityId: sub.id,
    actorId: userId,
    before: { planId: sub.planId, planName: sub.plan.name },
    after: {
      planId: sub.planId,
      planName: sub.plan.name,
      pendingPlanId: newPlan.id,
      pendingPlanName: newPlan.name,
      effectiveAt: sub.currentPeriodEnd.toISOString(),
    },
  })

  return toSubscriptionDTO(updated as SubscriptionRow)
}

// ─────────────────────────────────────────────────────────────────────────────
// checkFeatureAccess — does the user's current plan include `feature`?
// ─────────────────────────────────────────────────────────────────────────────

export async function checkFeatureAccess(
  userId: string,
  feature: keyof PlanFeatures | string,
): Promise<boolean> {
  const { plan } = await getCurrentPlan(userId)
  return Boolean(plan.features[feature as keyof PlanFeatures])
}

// ─────────────────────────────────────────────────────────────────────────────
// checkLimit — is the user within their plan's limit for `key`?
// Returns { allowed, limit, current }.
// ─────────────────────────────────────────────────────────────────────────────

export async function checkLimit(
  userId: string,
  key: keyof PlanLimits | string,
  current: number,
): Promise<{ allowed: boolean; limit: number | null; current: number }> {
  const { plan } = await getCurrentPlan(userId)
  const limit = plan.limits[key as keyof PlanLimits]
  if (limit === undefined || limit === null) {
    return { allowed: true, limit: null, current }
  }
  return { allowed: current < limit, limit, current }
}

// ─────────────────────────────────────────────────────────────────────────────
// expireOverdueSubscriptions — for the cleanup worker.
// ─────────────────────────────────────────────────────────────────────────────

export async function expireOverdueSubscriptions(): Promise<number> {
  const result = await db.userSubscription.updateMany({
    where: {
      status: 'active',
      currentPeriodEnd: { lt: new Date() },
    },
    data: { status: 'expired' },
  })
  return result.count
}

// ─────────────────────────────────────────────────────────────────────────────
// revenue dashboard helpers (used by /api/admin/revenue)
// ─────────────────────────────────────────────────────────────────────────────

export interface RevenueDashboard {
  totalRevenue: number
  mrr: number // monthly recurring revenue (sum of active monthly subs + 1/12 of yearly)
  feesCollected: number
  subscriptionRevenue: number
  merchantFeeRevenue: number
  paymentFeeRevenue: number
  withdrawalFeeRevenue: number
  activeSubscriptions: number
  recentEvents: Array<{
    id: string
    type: string
    grossAmount: number
    feeAmount: number
    netAmount: number
    currency: string
    userId: string | null
    merchantId: string | null
    createdAt: string
  }>
  byPlan: Array<{ planName: string; subscribers: number; mrr: number }>
}

export async function getRevenueDashboard(): Promise<RevenueDashboard> {
  const [events, subs] = await Promise.all([
    db.revenueEvent.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    db.userSubscription.findMany({
      where: { status: 'active' },
      include: { plan: true },
    }),
  ])

  const totalRevenue = sum(events, (e) => e.feeAmount) + sum(
    events.filter((e) => e.type === 'subscription'),
    (e) => e.grossAmount,
  )
  const totalFeesCollected = sum(
    events.filter((e) => e.type !== 'subscription'),
    (e) => e.feeAmount,
  )
  const subscriptionRevenue = sum(
    events.filter((e) => e.type === 'subscription'),
    (e) => e.grossAmount,
  )
  const merchantFeeRevenue = sum(
    events.filter((e) => e.type === 'merchant_fee'),
    (e) => e.feeAmount,
  )
  const paymentFeeRevenue = sum(
    events.filter((e) => e.type === 'payment_fee'),
    (e) => e.feeAmount,
  )
  const withdrawalFeeRevenue = sum(
    events.filter((e) => e.type === 'withdrawal_fee'),
    (e) => e.feeAmount,
  )

  // MRR = sum of monthly subs + (yearly subs / 12)
  let mrr = 0
  for (const s of subs) {
    if (s.period === 'monthly') mrr += s.plan.priceMonthly
    else mrr += s.plan.priceYearly / 12
  }

  // By-plan breakdown.
  const byPlanMap = new Map<string, { subscribers: number; mrr: number }>()
  for (const s of subs) {
    const key = s.plan.name
    const cur = byPlanMap.get(key) ?? { subscribers: 0, mrr: 0 }
    cur.subscribers += 1
    if (s.period === 'monthly') cur.mrr += s.plan.priceMonthly
    else cur.mrr += s.plan.priceYearly / 12
    byPlanMap.set(key, cur)
  }

  return {
    totalRevenue: round(totalRevenue),
    mrr: round(mrr),
    feesCollected: round(totalFeesCollected),
    subscriptionRevenue: round(subscriptionRevenue),
    merchantFeeRevenue: round(merchantFeeRevenue),
    paymentFeeRevenue: round(paymentFeeRevenue),
    withdrawalFeeRevenue: round(withdrawalFeeRevenue),
    activeSubscriptions: subs.length,
    recentEvents: events.map((e) => ({
      id: e.id,
      type: e.type,
      grossAmount: e.grossAmount,
      feeAmount: e.feeAmount,
      netAmount: e.netAmount,
      currency: e.currency,
      userId: e.userId,
      merchantId: e.merchantId,
      createdAt: e.createdAt.toISOString(),
    })),
    byPlan: [...byPlanMap.entries()].map(([planName, v]) => ({
      planName,
      subscribers: v.subscribers,
      mrr: round(v.mrr),
    })),
  }
}

function sum<T>(arr: T[], fn: (t: T) => number): number {
  return arr.reduce((acc, x) => acc + fn(x), 0)
}

function round(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
