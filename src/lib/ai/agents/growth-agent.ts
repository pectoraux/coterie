/**
 * Growth Agent — tracks user acquisition, conversion, retention, and churn.
 */

import { db } from '@/lib/db'
import { logger } from '@/lib/observability/logger'
import { BaseAgent, type AgentContext, type AgentResult } from '../runtime'

export class GrowthAgent extends BaseAgent {
  name = 'growth-tracker'
  description = 'Tracks user acquisition, conversion, retention, churn metrics'
  allowedTools: string[] = []

  systemPrompt = `You are Coterie's growth agent. You analyze:
- New user registrations (daily/weekly/monthly)
- Conversion: signup → profile creation → first partnership
- Retention: DAU, WAU, MAU
- Churn: users who haven't logged in for 30+ days
- Revenue: MRR, ARPU

Output a concise growth report with key metrics + recommendations.`

  protected async callLLM(): Promise<AgentResult> {
    const now = new Date()
    const oneDayAgo = new Date(now.getTime() - 86400000)
    const oneWeekAgo = new Date(now.getTime() - 7 * 86400000)
    const oneMonthAgo = new Date(now.getTime() - 30 * 86400000)

    // Registrations
    const newToday = await db.user.count({ where: { createdAt: { gt: oneDayAgo } } })
    const newThisWeek = await db.user.count({ where: { createdAt: { gt: oneWeekAgo } } })
    const newThisMonth = await db.user.count({ where: { createdAt: { gt: oneMonthAgo } } })
    const totalUsers = await db.user.count()

    // Active users
    const dau = await db.user.count({ where: { lastLoginAt: { gt: oneDayAgo } } })
    const wau = await db.user.count({ where: { lastLoginAt: { gt: oneWeekAgo } } })
    const mau = await db.user.count({ where: { lastLoginAt: { gt: oneMonthAgo } } })

    // Conversion
    const onboarded = await db.user.count({ where: { isOnboarded: true } })
    const withPartnership = await db.partnership.groupBy({
      by: ['holderId'],
      _count: { holderId: true },
    })
    const conversionRate = totalUsers > 0 ? ((withPartnership.length / totalUsers) * 100).toFixed(1) : '0'

    // Churn (users who haven't logged in for 30+ days)
    const churned = await db.user.count({
      where: {
        lastLoginAt: { lt: oneMonthAgo },
        status: 'active',
      },
    })
    const churnRate = mau > 0 ? ((churned / mau) * 100).toFixed(1) : '0'

    // Revenue (last 30 days)
    const revenue = await db.walletTransaction.aggregate({
      where: {
        type: { in: ['subscription', 'payout'] },
        createdAt: { gt: oneMonthAgo },
        status: 'completed',
      },
      _sum: { amount: true },
    })

    const report = `Growth Report (${now.toISOString().split('T')[0]})

Registrations:
  - Today: ${newToday}
  - This week: ${newThisWeek}
  - This month: ${newThisMonth}
  - Total users: ${totalUsers}

Active Users:
  - DAU: ${dau}
  - WAU: ${wau}
  - MAU: ${mau}

Conversion:
  - Onboarded: ${onboarded} (${totalUsers > 0 ? ((onboarded / totalUsers) * 100).toFixed(1) : 0}%)
  - With partnership: ${withPartnership.length} (${conversionRate}%)

Retention:
  - Churned (30d inactive): ${churned} (${churnRate}% of MAU)

Revenue (30d):
  - Total: ${revenue._sum.amount || 0}

Recommendations:
  ${churnRate > 10 ? '⚠️ High churn rate — investigate user engagement' : '✅ Churn rate is healthy'}
  ${conversionRate < '20' ? '⚠️ Low conversion — review onboarding flow' : '✅ Conversion is on track'}
  ${dau / (totalUsers || 1) < 0.1 ? '⚠️ Low DAU/Total ratio — consider re-engagement campaigns' : '✅ DAU is healthy'}
`

    logger.info('[growth-agent] report generated', { totalUsers, dau, churnRate })

    return {
      response: report,
      actions: [],
      toolsUsed: [],
      confidence: 1.0,
    }
  }
}
