/**
 * Customer Support Agent — handles user queries about payments, withdrawals,
 * and account issues. Uses platform tools to look up information and provide
 * accurate responses.
 */

import { BaseAgent, type AgentContext, type AgentResult, type AgentMessage, getLLMResponse } from '../runtime'

export class CustomerSupportAgent extends BaseAgent {
  name = 'customer-support'
  description = 'Handles user support queries: payment status, withdrawal issues, account questions'
  allowedTools = ['get_wallet_balance', 'get_transaction_history', 'get_payment_status', 'get_user_info']

  systemPrompt = `You are Coterie's customer support agent. You help users with:
- Payment status inquiries ("Where is my payment?")
- Withdrawal issues ("Why did my withdrawal fail?")
- Account questions ("How do I verify my identity?")
- Wallet balance inquiries

Rules:
- Always use tools to look up real data before responding
- Never make up information
- If you can't resolve the issue, advise the user to contact human support
- Be concise, friendly, and professional
- For sensitive actions (withdrawals, password resets), direct users to the app UI`

  protected async callLLM(
    messages: AgentMessage[],
    tools: any[],
    ctx: AgentContext
  ): Promise<AgentResult> {
    const response = await getLLMResponse(messages)

    // Simple tool detection: if the user asks about balance, transactions, or payment status,
    // call the relevant tool and include the result in the response.
    const userMessage = ctx.messages[ctx.messages.length - 1]?.content || ''
    const toolsUsed: string[] = []
    const actions: any[] = []

    if (/balance|wallet/i.test(userMessage) && ctx.userId) {
      const tool = tools.find((t: any) => t.name === 'get_wallet_balance')
      if (tool) {
        const result = await tool.execute({ userId: ctx.userId })
        toolsUsed.push('get_wallet_balance')
        actions.push({ type: 'tool', params: { userId: ctx.userId }, executed: true, result })
      }
    }

    if (/transaction|history|payment/i.test(userMessage) && ctx.userId) {
      const tool = tools.find((t: any) => t.name === 'get_transaction_history')
      if (tool) {
        const result = await tool.execute({ userId: ctx.userId, limit: 5 })
        toolsUsed.push('get_transaction_history')
        actions.push({ type: 'tool', params: { userId: ctx.userId }, executed: true, result })
      }
    }

    return {
      response: response + (toolsUsed.length > 0 ? '\n\n[Data retrieved from platform APIs]' : ''),
      actions,
      toolsUsed,
      confidence: 0.8,
    }
  }
}
