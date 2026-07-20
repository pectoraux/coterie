import { db } from '@/lib/db'
import { logger } from '@/lib/observability/logger'
import { notify } from '@/lib/notifications'

export interface AutomationActionDef {
  type: 'send_email' | 'send_sms' | 'call_webhook' | 'update_crm' | 'notify_slack' | 'create_accounting_record' | 'update_analytics' | 'create_task'
  config: Record<string, unknown>
}

export async function createRule(def: { name: string; description?: string; trigger: string; conditions?: unknown[]; actions: AutomationActionDef[]; tenantId?: string }) {
  return db.automationRule.create({
    data: {
      name: def.name, description: def.description, trigger: def.trigger,
      conditions: def.conditions ? JSON.stringify(def.conditions) : null,
      actions: JSON.stringify(def.actions), tenantId: def.tenantId,
    },
  })
}

export async function triggerEvent(eventType: string, entityType?: string, entityId?: string, context?: Record<string, unknown>) {
  const rules = await db.automationRule.findMany({ where: { trigger: eventType, enabled: true } })
  for (const rule of rules) {
    try {
      const conditions = rule.conditions ? JSON.parse(rule.conditions) : []
      if (conditions.length > 0 && !evaluateConditions(conditions, context)) continue

      const execution = await db.automationExecution.create({
        data: { ruleId: rule.id, triggerEvent: eventType, entityType, entityId, status: 'running', startedAt: new Date() },
      })
      await processExecution(execution.id, JSON.parse(rule.actions), context)
    } catch (e) {
      logger.error('[automation] rule execution failed', { ruleId: rule.id, error: e })
    }
  }
}

export async function processExecution(executionId: string, actions: AutomationActionDef[], context?: Record<string, unknown>) {
  for (const action of actions) {
    const actionRecord = await db.automationAction.create({
      data: { executionId, type: action.type, config: JSON.stringify(action.config) },
    })
    try {
      const result = await executeAction(action, context)
      await db.automationAction.update({ where: { id: actionRecord.id }, data: { status: 'success', result: JSON.stringify(result), executedAt: new Date() } })
    } catch (e) {
      await db.automationAction.update({ where: { id: actionRecord.id }, data: { status: 'failed', attempts: { increment: 1 }, result: JSON.stringify({ error: (e as Error).message }) } })
    }
  }
  await db.automationExecution.update({ where: { id: executionId }, data: { status: 'completed', completedAt: new Date() } })
}

async function executeAction(action: AutomationActionDef, context?: Record<string, unknown>): Promise<unknown> {
  switch (action.type) {
    case 'send_email':
      // Uses email service — stub for now
      logger.info('[automation] send_email', action.config)
      return { sent: true }
    case 'send_sms':
      logger.info('[automation] send_sms', action.config)
      return { sent: true }
    case 'call_webhook': {
      const { url, payload, secret } = action.config
      const res = await fetch(url as string, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(secret ? { 'X-Webhook-Signature': secret as string } : {}) },
        body: JSON.stringify({ ...payload, context }),
      })
      return { status: res.status }
    }
    case 'notify_slack': {
      const { webhook_url, message } = action.config
      if (webhook_url) {
        await fetch(webhook_url as string, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: message }) })
      }
      return { sent: true }
    }
    case 'create_accounting_record':
      logger.info('[automation] create_accounting_record', action.config)
      return { created: true }
    case 'update_analytics':
      logger.info('[automation] update_analytics', action.config)
      return { updated: true }
    case 'create_task': {
      const { assigneeId, title } = action.config
      if (assigneeId) {
        await notify(assigneeId as string, { type: 'task', title: title as string || 'New task', body: 'A task has been assigned to you.' })
      }
      return { created: true }
    }
    default:
      return { unknown: true }
  }
}

function evaluateConditions(conditions: unknown[], context?: Record<string, unknown>): boolean {
  if (!context) return conditions.length === 0
  return conditions.every((c) => {
    const cond = c as { field: string; operator: string; value: unknown }
    const val = context[cond.field]
    switch (cond.operator) {
      case 'eq': return val === cond.value
      case 'ne': return val !== cond.value
      case 'gt': return typeof val === 'number' && val > (cond.value as number)
      case 'lt': return typeof val === 'number' && val < (cond.value as number)
      case 'in': return Array.isArray(cond.value) && cond.value.includes(val)
      default: return false
    }
  })
}
