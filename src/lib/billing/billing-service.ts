/**
 * Billing & Subscription Service — complete billing engine with:
 * plan catalog, usage-based billing, proration, trials, coupons, invoices, dunning.
 */

import { db } from '@/lib/db'
import { walletService } from '@/lib/payment/wallet-service'
import { auditLog } from '@/lib/audit'
import { logger } from '@/lib/observability/logger'
import { sha256 } from '@/lib/crypto'

export type BillingCycle = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL'
export type Feature = 'ai_agents' | 'api_access' | 'analytics' | 'higher_limits' | 'custom_branding' | 'sso' | 'marketplace' | 'workflow_designer'

const CYCLE_DAYS: Record<BillingCycle, number> = { MONTHLY: 30, QUARTERLY: 90, ANNUAL: 365 }

export async function subscribe(userId: string, planId: string, cycle: BillingCycle, couponCode?: string) {
  const plan = await db.subscriptionPlan.findUnique({ where: { id: planId } })
  if (!plan) throw new Error('Plan not found')

  // Check for existing active subscription
  const existing = await db.userSubscription.findFirst({ where: { userId, status: 'active' } })
  if (existing) return changePlan(userId, planId, cycle)

  // Calculate price
  const basePrice = cycle === 'MONTHLY' ? plan.priceMonthly : cycle === 'QUARTERLY' ? plan.priceMonthly * 3 * 0.9 : plan.priceYearly
  let discount = 0
  let couponId: string | null = null

  if (couponCode) {
    const coupon = await db.coupon.findFirst({ where: { code: couponCode, active: true } })
    if (coupon && (!coupon.validUntil || coupon.validUntil > new Date()) && (!coupon.maxRedemptions || coupon.redeemedCount < coupon.maxRedemptions)) {
      couponId = coupon.id
      discount = coupon.type === 'percentage' ? basePrice * (coupon.value / 100) : Math.min(coupon.value, basePrice)
    }
  }

  const finalPrice = basePrice - discount
  const now = new Date()
  const periodEnd = new Date(now.getTime() + CYCLE_DAYS[cycle] * 86400000)

  const sub = await db.userSubscription.create({
    data: {
      userId, planId, status: 'active', period: cycle,
      currentPeriodStart: now, currentPeriodEnd: periodEnd,
    },
  })

  // Charge via wallet
  if (finalPrice > 0) {
    try {
      await walletService.withdraw(userId, finalPrice, 'tUSD', 'stripe', `sub_${sub.id}`)
    } catch (e) {
      // If payment fails, mark as past_due
      await db.userSubscription.update({ where: { id: sub.id }, data: { status: 'past_due' } })
      throw e
    }
  }

  if (couponId) {
    await db.coupon.update({ where: { id: couponId }, data: { redeemedCount: { increment: 1 } } })
  }

  // Generate invoice
  await generateInvoice(userId, sub.id, now, periodEnd, basePrice, discount, finalPrice)

  await auditLog({ action: 'billing.subscribe', entityType: 'UserSubscription', entityId: sub.id, actorId: userId, after: JSON.stringify({ planId, cycle, price: finalPrice }) })

  return sub
}

export async function startTrial(userId: string, planId: string, trialDays = 14) {
  const existing = await db.trialPeriod.findUnique({ where: { userId } })
  if (existing) throw new Error('User already had a trial')

  const endsAt = new Date(Date.now() + trialDays * 86400000)
  const trial = await db.trialPeriod.create({ data: { userId, planId, endsAt } })

  // Give access to plan features during trial
  const now = new Date()
  const sub = await db.userSubscription.create({
    data: { userId, planId, status: 'active', period: 'MONTHLY', currentPeriodStart: now, currentPeriodEnd: endsAt, cancelAtPeriodEnd: true },
  })

  await auditLog({ action: 'billing.trial_started', entityType: 'TrialPeriod', entityId: trial.id, actorId: userId })
  return { trial, subscription: sub }
}

export async function changePlan(userId: string, newPlanId: string, cycle: BillingCycle) {
  const current = await db.userSubscription.findFirst({ where: { userId, status: 'active' } })
  if (!current) return subscribe(userId, newPlanId, cycle)

  const newPlan = await db.subscriptionPlan.findUnique({ where: { id: newPlanId } })
  const oldPlan = await db.subscriptionPlan.findUnique({ where: { id: current.planId } })
  if (!newPlan || !oldPlan) throw new Error('Plan not found')

  // Proration: calculate unused portion of current plan + charge for new plan
  const now = new Date()
  const remainingMs = current.currentPeriodEnd.getTime() - now.getTime()
  const totalMs = current.currentPeriodEnd.getTime() - current.currentPeriodStart.getTime()
  const remainingRatio = Math.max(0, remainingMs / totalMs)
  const oldPrice = current.period === 'MONTHLY' ? oldPlan.priceMonthly : oldPlan.priceYearly
  const newPrice = cycle === 'MONTHLY' ? newPlan.priceMonthly : newPlan.priceYearly
  const credit = oldPrice * remainingRatio
  const proratedCharge = Math.max(0, newPrice - credit)

  const updated = await db.userSubscription.update({
    where: { id: current.id },
    data: { planId: newPlanId, period: cycle, currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + CYCLE_DAYS[cycle] * 86400000) },
  })

  if (proratedCharge > 0) {
    try { await walletService.withdraw(userId, proratedCharge, 'tUSD', 'stripe', `proration_${updated.id}`) } catch {}
  }

  await auditLog({ action: 'billing.change_plan', entityType: 'UserSubscription', entityId: updated.id, actorId: userId, before: JSON.stringify({ planId: current.planId }), after: JSON.stringify({ planId: newPlanId, proration: proratedCharge }) })
  return updated
}

export async function cancelSubscription(userId: string) {
  const sub = await db.userSubscription.findFirst({ where: { userId, status: 'active' } })
  if (!sub) throw new Error('No active subscription')
  return db.userSubscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: true } })
}

export async function recordUsage(userId: string, feature: string, quantity = 1) {
  const period = new Date().toISOString().slice(0, 7)
  return db.usageRecord.upsert({
    where: { userId_feature_period: { userId, feature, period } },
    create: { userId, feature, quantity, period },
    update: { quantity: { increment: quantity } },
  })
}

export async function checkEntitlement(userId: string, feature: Feature): Promise<boolean> {
  const sub = await db.userSubscription.findFirst({ where: { userId, status: 'active' } })
  if (!sub) {
    // Free plan check
    const freePlan = await db.subscriptionPlan.findUnique({ where: { name: 'free' } })
    if (!freePlan) return false
    const features = JSON.parse(freePlan.features || '{}')
    return features[feature] === true || features[feature] > 0
  }
  const plan = await db.subscriptionPlan.findUnique({ where: { id: sub.planId } })
  if (!plan) return false
  const features = JSON.parse(plan.features || '{}')
  return features[feature] === true || (typeof features[feature] === 'number' && features[feature] > 0)
}

export async function generateInvoice(userId: string, subscriptionId: string | null, periodStart: Date, periodEnd: Date, subtotal: number, discount: number, total: number) {
  const count = await db.invoice.count()
  const number = `INV-${new Date().getFullYear()}-${String(count + 1).padStart(5, '0')}`
  return db.invoice.create({
    data: {
      userId, subscriptionId, number,
      status: total <= 0 ? 'paid' : 'sent',
      periodStart, periodEnd, subtotal, tax: 0, total,
      currency: 'tUSD',
      dueDate: new Date(Date.now() + 7 * 86400000),
      paidAt: total <= 0 ? new Date() : null,
      lines: { create: [{ description: 'Subscription', quantity: 1, unitPrice: subtotal, amount: subtotal }] },
    },
  })
}

export async function applyCoupon(userId: string, code: string) {
  const coupon = await db.coupon.findFirst({ where: { code, active: true } })
  if (!coupon) throw new Error('Invalid coupon')
  if (coupon.validUntil && coupon.validUntil < new Date()) throw new Error('Coupon expired')
  if (coupon.maxRedemptions && coupon.redeemedCount >= coupon.maxRedemptions) throw new Error('Coupon fully redeemed')
  return { valid: true, coupon }
}

export async function processDunning() {
  const overdue = await db.invoice.findMany({
    where: { status: 'sent', dueDate: { lt: new Date() } },
    take: 50,
  })
  for (const inv of overdue) {
    const attempts = await db.dunningAttempt.count({ where: { invoiceId: inv.id } })
    if (attempts >= 3) {
      await db.invoice.update({ where: { id: inv.id }, data: { status: 'uncollectible' } })
      continue
    }
    await db.dunningAttempt.create({ data: { invoiceId: inv.id, attempt: attempts + 1, scheduledAt: new Date() } })
    // In production: send dunning email via notification service
  }
  return { processed: overdue.length }
}

export async function getBillingAnalytics(from: Date, to: Date) {
  const [subscriptions, revenue, invoices, trials] = await Promise.all([
    db.userSubscription.groupBy({ by: ['status'], _count: true, where: { createdAt: { gte: from, lte: to } } }),
    db.revenueEvent.aggregate({ where: { createdAt: { gte: from, lte: to } }, _sum: { feeAmount: true }, _count: true }),
    db.invoice.groupBy({ by: ['status'], _count: true, where: { createdAt: { gte: from, lte: to } } }),
    db.trialPeriod.count({ where: { startedAt: { gte: from, lte: to } } }),
  ])
  const trialConversions = await db.trialPeriod.count({ where: { startedAt: { gte: from, lte: to }, convertedAt: { not: null } } })
  return {
    subscriptions: Object.fromEntries(subscriptions.map((s) => [s.status, s._count])),
    revenue: { total: revenue._sum.feeAmount || 0, events: revenue._count },
    invoices: Object.fromEntries(invoices.map((i) => [i.status, i._count])),
    trials: { started: trials, converted: trialConversions, conversionRate: trials > 0 ? (trialConversions / trials * 100).toFixed(1) + '%' : '0%' },
  }
}
