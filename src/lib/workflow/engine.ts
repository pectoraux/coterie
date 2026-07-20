import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'

export interface WorkflowStep {
  name: string
  action: 'auto_approve' | 'human_approve' | 'ai_approve' | 'branch' | 'timer' | 'notify'
  approverRole?: string
  slaHours?: number
  branchOn?: Record<string, string>
  conditions?: Record<string, unknown>
}

export interface WorkflowDefinition {
  steps: WorkflowStep[]
}

export async function createWorkflow(def: { name: string; description?: string; trigger: string; steps: WorkflowStep[]; tenantId?: string }) {
  return db.workflow.create({
    data: {
      name: def.name,
      description: def.description,
      trigger: def.trigger,
      tenantId: def.tenantId,
      definition: JSON.stringify({ steps: def.steps }),
    },
  })
}

export async function startInstance(workflowId: string, entityType: string, entityId: string, context?: Record<string, unknown>) {
  const workflow = await db.workflow.findUnique({ where: { id: workflowId } })
  if (!workflow) throw new Error('Workflow not found')
  const def = JSON.parse(workflow.definition) as WorkflowDefinition
  const slaDeadline = def.steps[0]?.slaHours ? new Date(Date.now() + def.steps[0].slaHours * 3600000) : null
  return db.workflowInstance.create({
    data: {
      workflowId, entityType, entityId, status: 'in_progress', currentStep: 0,
      context: context ? JSON.stringify(context) : null,
      slaDeadline,
    },
  })
}

export async function processStep(instanceId: string, decision: 'approved' | 'rejected' | 'escalated', actorId?: string, comment?: string) {
  const instance = await db.workflowInstance.findUnique({ where: { id: instanceId }, include: { workflow: true } })
  if (!instance) throw new Error('Instance not found')
  const def = JSON.parse(instance.workflow.definition) as WorkflowDefinition
  const step = def.steps[instance.currentStep]
  if (!step) throw new Error('No more steps')

  await db.workflowStepLog.create({
    data: {
      instanceId, stepIndex: instance.currentStep, stepName: step.name, action: step.action,
      actorType: actorId ? 'human' : 'system', actorId, decision, comment,
    },
  })

  const nextStep = instance.currentStep + 1
  if (decision === 'rejected') {
    return db.workflowInstance.update({ where: { id: instanceId }, data: { status: 'rejected', completedAt: new Date() } })
  }
  if (decision === 'escalated') {
    return db.workflowInstance.update({ where: { id: instanceId }, data: { status: 'escalated' } })
  }
  if (nextStep >= def.steps.length) {
    return db.workflowInstance.update({ where: { id: instanceId }, data: { status: 'approved', currentStep: nextStep, completedAt: new Date() } })
  }
  const nextSla = def.steps[nextStep]?.slaHours ? new Date(Date.now() + def.steps[nextStep].slaHours! * 3600000) : null
  return db.workflowInstance.update({ where: { id: instanceId }, data: { currentStep: nextStep, slaDeadline: nextSla } })
}

export async function checkSLA() {
  const overdue = await db.workflowInstance.findMany({
    where: { status: 'in_progress', slaDeadline: { lt: new Date() } },
    take: 50,
  })
  for (const inst of overdue) {
    await db.workflowInstance.update({ where: { id: inst.id }, data: { status: 'escalated' } })
  }
  return { escalated: overdue.length }
}

export async function getInstances(filter: { status?: string; entityType?: string; entityId?: string }) {
  return db.workflowInstance.findMany({
    where: filter,
    include: { workflow: true, steps: { orderBy: { executedAt: 'desc' } } },
    orderBy: { createdAt: 'desc' },
    take: 50,
  })
}
