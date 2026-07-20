/**
 * Platform tools available to AI agents.
 * Each tool wraps a domain service call with safety checks + audit logging.
 */

import { db } from '@/lib/db'
import { walletService } from '@/lib/payment/wallet-service'
import { riskEngine } from '@/lib/risk/engine'
import { getVerificationStatus, getTrustScore } from '@/lib/identity/service'
import { registerTool, type AgentTool } from '../runtime'

// ── Payment Tools ────────────────────────────────────────────────────────────

export const getWalletBalanceTool: AgentTool = {
  name: 'get_wallet_balance',
  description: 'Get the current wallet balance for a user',
  parameters: {
    userId: { type: 'string', description: 'The user ID', required: true },
    currency: { type: 'string', description: 'Currency code (e.g. tUSD, tGHS)', required: false },
  },
  async execute(params) {
    const balance = await walletService.getBalance(params.userId as string, params.currency as string | undefined)
    return { balance: balance.balance, currency: balance.currency, locked: balance.lockedBalance }
  },
}

export const getTransactionHistoryTool: AgentTool = {
  name: 'get_transaction_history',
  description: 'Get recent transactions for a user',
  parameters: {
    userId: { type: 'string', description: 'The user ID', required: true },
    limit: { type: 'number', description: 'Max results (default 10)', required: false },
  },
  async execute(params) {
    const txs = await db.walletTransaction.findMany({
      where: { userId: params.userId as string },
      orderBy: { createdAt: 'desc' },
      take: (params.limit as number) || 10,
    })
    return { transactions: txs.map((t) => ({ type: t.type, amount: t.amount, status: t.status, date: t.createdAt, description: t.description })) }
  },
}

export const getPaymentStatusTool: AgentTool = {
  name: 'get_payment_status',
  description: 'Check the status of a payment intent',
  parameters: {
    intentId: { type: 'string', description: 'The payment intent ID', required: true },
  },
  async execute(params) {
    const intent = await db.paymentIntent.findUnique({ where: { id: params.intentId as string } })
    if (!intent) return { error: 'Payment intent not found' }
    return { status: intent.status, amount: intent.amount, currency: intent.currency, type: intent.intentType }
  },
}

// ── Risk Tools ───────────────────────────────────────────────────────────────

export const assessRiskTool: AgentTool = {
  name: 'assess_risk',
  description: 'Assess the risk score for a user or transaction',
  parameters: {
    userId: { type: 'string', description: 'The user ID', required: true },
    amount: { type: 'number', description: 'Transaction amount (optional)', required: false },
    transactionType: { type: 'string', description: 'deposit | withdrawal | transfer', required: false },
  },
  async execute(params) {
    const score = await riskEngine.assess({
      userId: params.userId as string,
      amount: params.amount as number | undefined,
      transactionType: params.transactionType as any,
    })
    return { score: score.score, level: score.level, action: score.action, factors: score.factors }
  },
}

// ── Identity Tools ───────────────────────────────────────────────────────────

export const getIdentityStatusTool: AgentTool = {
  name: 'get_identity_status',
  description: 'Check a user identity verification status and trust score',
  parameters: {
    userId: { type: 'string', description: 'The user ID', required: true },
  },
  async execute(params) {
    const status = await getVerificationStatus(params.userId as string)
    const trust = await getTrustScore(params.userId as string)
    return { verified: status?.status === 'verified', trustScore: trust.score, trustFactors: trust.factors }
  },
}

// ── User Tools ───────────────────────────────────────────────────────────────

export const getUserInfoTool: AgentTool = {
  name: 'get_user_info',
  description: 'Get basic user information (name, email, role, status, account age)',
  parameters: {
    userId: { type: 'string', description: 'The user ID', required: true },
  },
  async execute(params) {
    const user = await db.user.findUnique({
      where: { id: params.userId as string },
      select: { id: true, name: true, email: true, role: true, status: true, createdAt: true, lastLoginAt: true, isOnboarded: true },
    })
    if (!user) return { error: 'User not found' }
    return {
      ...user,
      accountAgeDays: Math.floor((Date.now() - user.createdAt.getTime()) / 86400000),
    }
  },
}

// ── Register all tools ───────────────────────────────────────────────────────

export function registerPlatformTools(): void {
  registerTool(getWalletBalanceTool)
  registerTool(getTransactionHistoryTool)
  registerTool(getPaymentStatusTool)
  registerTool(assessRiskTool)
  registerTool(getIdentityStatusTool)
  registerTool(getUserInfoTool)
}
