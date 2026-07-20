/**
 * Saga orchestrator — distributed-transaction-style coordination across
 * multiple aggregates. Sagas are used for every multi-step financial flow
 * (ActivatePartnership, ProcessMonthlyPayment, ProcessDeposit, ProcessWithdrawal,
 * CompleteLottery, AcceptSwap, ...).
 *
 * Pattern:
 *  1. `createSaga` writes a Saga row with a list of pending step names.
 *  2. `runSaga(definition, context)` executes each step in order, calling
 *     `startStep` / `completeStep` / `failStep` and pushing compensation
 *     actions via `recordCompensation` as it goes.
 *  3. On any step failure, the saga is marked `compensating` and each
 *     completed step's `compensate` callback is invoked in REVERSE order.
 *  4. `markCompleted` / `markFailed` set the final state.
 *
 * All step state is persisted in the `Saga.steps` JSON column so that an
 * interrupted saga can be inspected (and, if needed, resumed manually).
 */

import { db } from '@/lib/db'
import { newCorrelationId } from '@/lib/crypto'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type SagaStepStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'compensated'
  | 'skipped'

export interface SagaStep {
  step: string
  status: SagaStepStatus
  startedAt?: string
  finishedAt?: string
  error?: string
}

export interface SagaCompensationEntry {
  step: string
  action: string
  at: string
}

export type SagaState = 'running' | 'completed' | 'compensating' | 'failed'

/** Free-form context bag passed to step runners and compensators. */
export type SagaContext = Record<string, unknown> & {
  correlationId?: string
  actorId?: string
}

/** Helpers handed to every step run / compensate call. */
export interface SagaHelpers {
  sagaId: string
  correlationId: string
  /** Push a forward-flow compensation record (what would need undoing). */
  recordCompensation: (step: string, action: string) => Promise<void>
}

export interface SagaStepDefinition<C extends SagaContext = SagaContext> {
  name: string
  /** Forward action. Throw to fail the saga and trigger compensation. */
  run: (ctx: C, helpers: SagaHelpers) => Promise<void>
  /** Optional reverse action invoked on failure of any later step. */
  compensate?: (ctx: C, helpers: SagaHelpers) => Promise<void>
}

export interface SagaDefinition<C extends SagaContext = SagaContext> {
  sagaType: string
  steps: SagaStepDefinition<C>[]
}

// ─────────────────────────────────────────────────────────────────────────────
// SagaManager
// ─────────────────────────────────────────────────────────────────────────────

const SAFETY_MAX_STEPS = 100

export class SagaManager {
  /**
   * Create a Saga row with all steps in `pending` status. Returns the saga id.
   * The saga state starts as `running`.
   */
  async createSaga(
    sagaType: string,
    correlationId: string,
    steps: string[],
  ): Promise<string> {
    if (steps.length > SAFETY_MAX_STEPS) {
      throw new Error(`Saga has too many steps (${steps.length} > ${SAFETY_MAX_STEPS})`)
    }
    const sagaSteps: SagaStep[] = steps.map((s) => ({ step: s, status: 'pending' }))
    const saga = await db.saga.create({
      data: {
        sagaType,
        correlationId,
        state: 'running',
        steps: JSON.stringify(sagaSteps),
        compensationLog: '[]',
      },
    })
    return saga.id
  }

  /** Mark a step as `running` and set saga.currentStep. */
  async startStep(sagaId: string, step: string): Promise<void> {
    await this.mutateSteps(sagaId, (steps) => {
      const s = steps.find((x) => x.step === step)
      if (s) {
        s.status = 'running'
        s.startedAt = new Date().toISOString()
        s.error = undefined
      }
    })
    await db.saga.update({
      where: { id: sagaId },
      data: { currentStep: step },
    })
  }

  /** Mark a step as `completed`. */
  async completeStep(sagaId: string, step: string): Promise<void> {
    await this.mutateSteps(sagaId, (steps) => {
      const s = steps.find((x) => x.step === step)
      if (s) {
        s.status = 'completed'
        s.finishedAt = new Date().toISOString()
      }
    })
  }

  /** Mark a step as `failed` with the error message. */
  async failStep(sagaId: string, step: string, error: string): Promise<void> {
    await this.mutateSteps(sagaId, (steps) => {
      const s = steps.find((x) => x.step === step)
      if (s) {
        s.status = 'failed'
        s.finishedAt = new Date().toISOString()
        s.error = error.slice(0, 2000)
      }
    })
  }

  /** Append a compensation entry to compensationLog. */
  async recordCompensation(
    sagaId: string,
    step: string,
    action: string,
  ): Promise<void> {
    const saga = await db.saga.findUnique({ where: { id: sagaId } })
    if (!saga) return
    const log = parseArray<SagaCompensationEntry>(saga.compensationLog)
    log.push({ step, action, at: new Date().toISOString() })
    await db.saga.update({
      where: { id: sagaId },
      data: { compensationLog: JSON.stringify(log) },
    })
  }

  /**
   * Mark saga as `compensating` and walk compensationLog entries in REVERSE
   * order, marking their steps `compensated`. The actual undo work is
   * performed by `step.compensate` callbacks inside `runSaga` (or by an
   * external recovery worker). After replay, the saga is left in `failed`.
   */
  async compensate(sagaId: string): Promise<void> {
    const saga = await db.saga.findUnique({ where: { id: sagaId } })
    if (!saga) return
    await db.saga.update({
      where: { id: sagaId },
      data: { state: 'compensating' },
    })
    const log = parseArray<SagaCompensationEntry>(saga.compensationLog)
    for (let i = log.length - 1; i >= 0; i--) {
      const entry = log[i]
      if (!entry) continue
      await this.mutateSteps(sagaId, (steps) => {
        const s = steps.find((x) => x.step === entry.step)
        if (s && s.status === 'completed') {
          s.status = 'compensated'
        }
      })
    }
    await db.saga.update({
      where: { id: sagaId },
      data: { state: 'failed', currentStep: null },
    })
  }

  /** Mark saga as `completed`. */
  async markCompleted(sagaId: string): Promise<void> {
    await db.saga.update({
      where: { id: sagaId },
      data: { state: 'completed', currentStep: null },
    })
  }

  /** Mark saga as `failed`. */
  async markFailed(sagaId: string): Promise<void> {
    await db.saga.update({
      where: { id: sagaId },
      data: { state: 'failed' },
    })
  }

  /**
   * Execute a saga definition end-to-end.
   *  - Creates the Saga row.
   *  - Runs each step in order; on success records completion.
   *  - On failure: marks the failing step, flips saga to `compensating`,
   *    invokes each completed step's `compensate` callback in reverse,
   *    then marks the saga `failed` and re-throws the original error.
   *  - On full success: marks the saga `completed` and returns its id.
   */
  async runSaga<C extends SagaContext>(
    definition: SagaDefinition<C>,
    context: C,
  ): Promise<string> {
    const correlationId =
      (context.correlationId as string | undefined) ?? newCorrelationId()
    const stepNames = definition.steps.map((s) => s.name)
    const sagaId = await this.createSaga(
      definition.sagaType,
      correlationId,
      stepNames,
    )

    const helpers: SagaHelpers = {
      sagaId,
      correlationId,
      recordCompensation: (step, action) =>
        this.recordCompensation(sagaId, step, action),
    }

    const completed: SagaStepDefinition<C>[] = []

    try {
      for (const step of definition.steps) {
        await this.startStep(sagaId, step.name)
        try {
          await step.run(context, helpers)
          await this.completeStep(sagaId, step.name)
          completed.push(step)
        } catch (err: unknown) {
          const errMsg = err instanceof Error ? err.message : String(err)
          await this.failStep(sagaId, step.name, errMsg)
          // Begin compensation flow.
          await db.saga.update({
            where: { id: sagaId },
            data: { state: 'compensating' },
          })
          for (let i = completed.length - 1; i >= 0; i--) {
            const done = completed[i]
            if (!done) continue
            if (typeof done.compensate === 'function') {
              try {
                await done.compensate(context, helpers)
                await this.mutateSteps(sagaId, (steps) => {
                  const s = steps.find((x) => x.step === done.name)
                  if (s) s.status = 'compensated'
                })
              } catch (cErr: unknown) {
                const cMsg = cErr instanceof Error ? cErr.message : String(cErr)
                await this.recordCompensation(
                  sagaId,
                  done.name,
                  `compensation_failed: ${cMsg}`,
                )
              }
            }
          }
          await this.markFailed(sagaId)
          throw err
        }
      }
      await this.markCompleted(sagaId)
      return sagaId
    } catch (err) {
      // Re-throw so the caller knows the saga failed; full state is on the row.
      throw err
    }
  }

  /** Read a saga by id (for inspection / recovery UIs). */
  async getSaga(sagaId: string) {
    const saga = await db.saga.findUnique({ where: { id: sagaId } })
    if (!saga) return null
    return {
      ...saga,
      steps: parseArray<SagaStep>(saga.steps),
      compensationLog: parseArray<SagaCompensationEntry>(saga.compensationLog),
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Internal
  // ───────────────────────────────────────────────────────────────────────────

  private async mutateSteps(
    sagaId: string,
    fn: (steps: SagaStep[]) => void,
  ): Promise<void> {
    const saga = await db.saga.findUnique({ where: { id: sagaId } })
    if (!saga) return
    const steps = parseArray<SagaStep>(saga.steps)
    fn(steps)
    await db.saga.update({
      where: { id: sagaId },
      data: { steps: JSON.stringify(steps) },
    })
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function parseArray<T>(s: string | null | undefined): T[] {
  if (!s) return []
  try {
    const v = JSON.parse(s)
    return Array.isArray(v) ? (v as T[]) : []
  } catch {
    return []
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Singleton
// ─────────────────────────────────────────────────────────────────────────────

export const sagaManager = new SagaManager()
