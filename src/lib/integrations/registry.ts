import { db } from '@/lib/db'
import { logger } from '@/lib/observability/logger'

export interface IntegrationConnector {
  id: string
  name: string
  category: 'accounting' | 'crm' | 'erp' | 'email' | 'sms' | 'storage' | 'identity' | 'analytics' | 'collaboration'
  authenticate(config: Record<string, unknown>): Promise<boolean>
  testConnection(): Promise<boolean>
}

const registry = new Map<string, IntegrationConnector>()

export function registerConnector(connector: IntegrationConnector) {
  registry.set(connector.id, connector)
}

export function getConnector(name: string) {
  return registry.get(name)
}

export function listConnectors() {
  return Array.from(registry.values()).map((c) => ({ id: c.id, name: c.name, category: c.category }))
}

export async function createIntegration(tenantId: string | null, connectorName: string, config: Record<string, unknown>) {
  return db.integration.create({
    data: { tenantId, connectorName, category: getConnector(connectorName)?.category || 'unknown', config: JSON.stringify(config), status: 'pending' },
  })
}

export async function testIntegration(id: string) {
  const integration = await db.integration.findUnique({ where: { id } })
  if (!integration) throw new Error('Integration not found')
  const connector = getConnector(integration.connectorName)
  if (!connector) throw new Error('Connector not found')
  try {
    const ok = await connector.authenticate(JSON.parse(integration.config))
    await db.integration.update({ where: { id }, data: { status: ok ? 'connected' : 'error' } })
    return { ok }
  } catch (e) {
    await db.integration.update({ where: { id }, data: { status: 'error' } })
    return { ok: false, error: (e as Error).message }
  }
}

export async function listIntegrations(tenantId: string | null) {
  return db.integration.findMany({ where: { tenantId } })
}

// Register built-in connectors (stubs that document the integration point)
registerConnector({
  id: 'quickbooks', name: 'QuickBooks', category: 'accounting',
  async authenticate() { logger.info('[integration] QuickBooks auth stub'); return true },
  async testConnection() { return true },
})
registerConnector({
  id: 'xero', name: 'Xero', category: 'accounting',
  async authenticate() { logger.info('[integration] Xero auth stub'); return true },
  async testConnection() { return true },
})
registerConnector({
  id: 'salesforce', name: 'Salesforce', category: 'crm',
  async authenticate() { logger.info('[integration] Salesforce auth stub'); return true },
  async testConnection() { return true },
})
registerConnector({
  id: 'hubspot', name: 'HubSpot', category: 'crm',
  async authenticate() { logger.info('[integration] HubSpot auth stub'); return true },
  async testConnection() { return true },
})
registerConnector({
  id: 'sendgrid', name: 'SendGrid', category: 'email',
  async authenticate(config) { return !!config.apiKey },
  async testConnection() { return true },
})
registerConnector({
  id: 'google-analytics', name: 'Google Analytics 4', category: 'analytics',
  async authenticate() { return true },
  async testConnection() { return true },
})
registerConnector({
  id: 'slack', name: 'Slack', category: 'collaboration',
  async authenticate(config) { return !!config.webhookUrl },
  async testConnection() { return true },
})
