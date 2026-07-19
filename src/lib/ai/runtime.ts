/**
 * AI Agent Runtime — a tool-using agent framework.
 *
 * Agents receive a query, have access to platform tools (APIs), and produce
 * responses + actions. The runtime is provider-agnostic: it can use the
 * z-ai-web-dev-sdk LLM, OpenAI, or any LLM provider.
 *
 * Architecture:
 *   AI Agent Runtime
 *       |
 *   Tools (Platform APIs)
 *       |
 *   Domain Services (payments, identity, risk, etc.)
 */

import { db } from '@/lib/db'
import { logger } from '@/lib/observability/logger'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface AgentTool {
  name: string
  description: string
  parameters: Record<string, { type: string; description: string; required?: boolean }>
  execute(params: Record<string, unknown>): Promise<unknown>
}

export interface AgentContext {
  userId?: string
  role?: string
  sessionId: string
  messages: AgentMessage[]
  metadata?: Record<string, unknown>
}

export interface AgentMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  toolName?: string
  toolResult?: unknown
  timestamp?: string
}

export interface AgentResult {
  response: string
  actions: AgentAction[]
  toolsUsed: string[]
  confidence: number
}

export interface AgentAction {
  type: string
  params: Record<string, unknown>
  executed: boolean
  result?: unknown
}

// ─────────────────────────────────────────────────────────────────────────────
// Tool Registry
// ─────────────────────────────────────────────────────────────────────────────

const toolRegistry = new Map<string, AgentTool>()

export function registerTool(tool: AgentTool): void {
  toolRegistry.set(tool.name, tool)
}

export function getTool(name: string): AgentTool | undefined {
  return toolRegistry.get(name)
}

export function listTools(): AgentTool[] {
  return Array.from(toolRegistry.values())
}

// ─────────────────────────────────────────────────────────────────────────────
// Agent Base
// ─────────────────────────────────────────────────────────────────────────────

export abstract class BaseAgent {
  abstract name: string
  abstract description: string
  abstract systemPrompt: string
  allowedTools: string[] = []

  async run(ctx: AgentContext): Promise<AgentResult> {
    logger.info(`[ai-agent] ${this.name} started`, { userId: ctx.userId, sessionId: ctx.sessionId })

    const tools = this.allowedTools
      .map((n) => getTool(n))
      .filter((t): t is AgentTool => !!t)

    // Build the full prompt
    const systemMsg: AgentMessage = {
      role: 'system',
      content: this.systemPrompt + '\n\nAvailable tools:\n' + tools.map((t) => `- ${t.name}: ${t.description}`).join('\n'),
    }

    const messages = [systemMsg, ...ctx.messages]

    // Call the LLM (uses z-ai-web-dev-sdk if available, else a rule-based fallback)
    const response = await this.callLLM(messages, tools, ctx)

    logger.info(`[ai-agent] ${this.name} completed`, {
      userId: ctx.userId,
      toolsUsed: response.toolsUsed,
      confidence: response.confidence,
    })

    return response
  }

  protected abstract callLLM(
    messages: AgentMessage[],
    tools: AgentTool[],
    ctx: AgentContext
  ): Promise<AgentResult>

  protected async executeTool(name: string, params: Record<string, unknown>): Promise<unknown> {
    const tool = getTool(name)
    if (!tool) throw new Error(`Tool not found: ${name}`)
    return tool.execute(params)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// LLM Provider (lazy-loaded)
// ─────────────────────────────────────────────────────────────────────────────

let llmProvider: ((messages: AgentMessage[]) => Promise<string>) | null = null

export function setLLMProvider(provider: (messages: AgentMessage[]) => Promise<string>): void {
  llmProvider = provider
}

export async function getLLMResponse(messages: AgentMessage[]): Promise<string> {
  if (llmProvider) return llmProvider(messages)

  // No LLM provider configured — return a rule-based fallback.
  // To enable AI responses, call setLLMProvider() with your LLM function
  // (e.g. wrapping OpenAI, Anthropic, or z-ai-web-dev-sdk).
  const lastUserMsg = messages.filter((m) => m.role === 'user').pop()
  if (lastUserMsg) {
    const msg = lastUserMsg.content.toLowerCase()
    if (msg.includes('hello') || msg.includes('hi')) {
      return 'Hello! How can I help you today?'
    }
    if (msg.includes('balance')) {
      return 'I can check your wallet balance. Let me look that up for you.'
    }
    if (msg.includes('payment') || msg.includes('deposit')) {
      return 'I can help you with payment questions. Let me check the status for you.'
    }
    if (msg.includes('withdraw')) {
      return 'I can help with withdrawal questions. Please note that withdrawals require identity verification and may take 1-2 business days.'
    }
  }
  return 'I understand your request. A support agent will follow up shortly. You can also check the help center for common questions.'
}

// ─────────────────────────────────────────────────────────────────────────────
// Agent Registry
// ─────────────────────────────────────────────────────────────────────────────

const agentRegistry = new Map<string, BaseAgent>()

export function registerAgent(agent: BaseAgent): void {
  agentRegistry.set(agent.name, agent)
}

export function getAgent(name: string): BaseAgent | undefined {
  return agentRegistry.get(name)
}

export function listAgents(): { name: string; description: string }[] {
  return Array.from(agentRegistry.values()).map((a) => ({ name: a.name, description: a.description }))
}

export async function runAgent(name: string, ctx: AgentContext): Promise<AgentResult> {
  const agent = getAgent(name)
  if (!agent) throw new Error(`Agent not found: ${name}`)
  return agent.run(ctx)
}
