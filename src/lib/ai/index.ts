/**
 * AI agent registration — called at startup to register all agents + tools.
 */

import { registerAgent } from './runtime'
import { registerPlatformTools } from './tools/platform-tools'
import { CustomerSupportAgent } from './agents/support-agent'
import { FraudAgent } from './agents/fraud-agent'
import { GrowthAgent } from './agents/growth-agent'

let registered = false

export function registerAIAgents(): void {
  if (registered) return
  registered = true

  // Register platform tools
  registerPlatformTools()

  // Register agents
  registerAgent(new CustomerSupportAgent())
  registerAgent(new FraudAgent())
  registerAgent(new GrowthAgent())
}
