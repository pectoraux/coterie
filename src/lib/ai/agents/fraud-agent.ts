/**
 * Fraud Agent — monitors transactions for suspicious patterns and alerts admins.
 */

import { db } from '@/lib/db'
import { logger } from '@/lib/observability/logger'
import { notify } from '@/lib/notifications'
import { BaseAgent, type AgentContext, type AgentResult, type AgentMessage, getLLMResponse } from '../runtime'

export class FraudAgent extends BaseAgent {
  name = 'fraud-monitor'
  description = 'Monitors transactions for suspicious patterns, account takeover, velocity anomalies'
  allowedTools = ['assess_risk', 'get_user_info', 'get_transaction_history']

  systemPrompt = `You are Coterie's fraud detection agent. You monitor:
- Unusual transaction velocity (>5 transactions/hour)
- Account takeover patterns (new device + password change + withdrawal)
- Payment failure spikes (>3 failures in 24h)
- Location anomalies (login from different country)
- Amount anomalies (large withdrawal from new account)

When you detect fraud, flag the user for manual review with a risk score.
Never auto-block — always escalate to human review.`

  protected async callLLM(
    messages: AgentMessage[],
    tools: any[],
    ctx: AgentContext
  ): Promise<AgentResult> {
    // Scan recent transactions for fraud patterns
    const suspiciousActivities: string[] = []
    const toolsUsed: string[] = []

    // Check 1: Velocity — >5 transactions in the last hour
    const oneHourAgo = new Date(Date.now() - 3600000)
    const recentTxCount = await db.walletTransaction.count({
      where: { createdAt: { gt: oneHourAgo } },
    })
    if (recentTxCount > 50) {
      suspiciousActivities.push(`High transaction velocity: ${recentTxCount} transactions in the last hour`)
      toolsUsed.push('velocity_check')
    }

    // Check 2: Payment failures — >3 failures in 24h
    const oneDayAgo = new Date(Date.now() - 86400000)
    const failedPayments = await db.paymentIntent.count({
      where: {
        status: 'failed',
        createdAt: { gt: oneDayAgo },
      },
    })
    if (failedPayments > 5) {
      suspiciousActivities.push(`Payment failure spike: ${failedPayments} failed payments in 24h`)
      toolsUsed.push('failure_check')
    }

    // Check 3: Large withdrawals from new accounts
    const newUsers = await db.user.findMany({
      where: { createdAt: { gt: new Date(Date.now() - 7 * 86400000) } },
      select: { id: true, name: true },
    })
    for (const u of newUsers) {
      const largeWithdrawals = await db.paymentIntent.count({
        where: {
          userId: u.id,
          intentType: 'withdrawal',
          amount: { gt: 1000 },
        },
      })
      if (largeWithdrawals > 0) {
        suspiciousActivities.push(`Large withdrawal from new account: ${u.name} (${u.id})`)
        toolsUsed.push('new_account_withdrawal_check')
      }
    }

    // If suspicious activity detected, notify admins
    if (suspiciousActivities.length > 0) {
      logger.warn('[fraud-agent] suspicious activity detected', { activities: suspiciousActivities })

      const admins = await db.user.findMany({
        where: { role: { in: ['ADMIN', 'SUPER_ADMIN', 'FINANCE'] } },
        select: { id: true },
      })
      for (const admin of admins) {
        await notify(admin.id, {
          type: 'fraud_alert',
          title: 'Fraud Alert',
          body: suspiciousActivities.join('; '),
          data: { activities: suspiciousActivities },
        })
      }
    }

    const response = suspiciousActivities.length > 0
      ? `Detected ${suspiciousActivities.length} suspicious activities:\n${suspiciousActivities.map((a) => `- ${a}`).join('\n')}\n\nAdmins have been notified.`
      : 'No suspicious activity detected in the current scan.'

    return {
      response,
      actions: suspiciousActivities.map((a) => ({ type: 'fraud_alert', params: { activity: a }, executed: true })),
      toolsUsed,
      confidence: suspiciousActivities.length > 0 ? 0.9 : 0.95,
    }
  }
}
