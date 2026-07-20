/**
 * WorkerRunner — the polling loop that drains the job queue + dispatches
 * to registered handlers + maintains a cron-like scheduler for periodic
 * jobs.
 *
 * Lifecycle:
 *   - `start()` — kicks off the dequeue loop + all cron schedules.
 *   - `stop()`  — graceful drain (up to 10s) — used by the shutdown hook.
 *
 * The dequeue loop polls every 2s by default (configurable via
 * `WORKER_POLL_MS`). Each tick:
 *   1. Dequeue a batch of jobs (1 at a time for memory queue; BullMQ
 *      workers use the event-emitter pattern).
 *   2. Look up the handler in the registry.
 *   3. Invoke the handler inside try/catch.
 *      - On success: `ack(jobId)`.
 *      - On throw: `nack(jobId, error)` — exponential backoff handled
 *        by the queue; after `maxAttempts` the queue dead-letters the
 *        job (logged via AuditLog action `worker.dead_letter`).
 *
 * Cron schedules are simple `setInterval`s. Each fires a registered
 * callback on a fixed cadence. The callback typically enqueues a job
 * (rather than doing the work inline) so the queue's retry semantics
 * apply.
 *
 * Server-only.
 */

import { getQueue } from './factory'
import { getWorkerHandler, listJobTypes } from './registry'
import { auditLog } from '@/lib/audit'
import { isShuttingDown, registerShutdownTask } from '@/lib/runtime/shutdown'

const DEFAULT_POLL_MS = 2_000
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000

// Async loader — dynamically imports all 7 worker modules so their
// `registerWorker` side-effects run. Returns a promise that resolves
// once all modules are loaded.
async function loadHandlers(): Promise<void> {
  try {
    await Promise.all([
      import('./jobs/payment-webhook-worker'),
      import('./jobs/subscription-cycle-worker'),
      import('./jobs/notification-worker'),
      import('./jobs/recommendation-worker'),
      import('./jobs/media-processing-worker'),
      import('./jobs/verification-expiry-worker'),
      import('./jobs/reconciliation-worker'),
      import('./jobs/integrity-worker'),
    ])
  } catch (err) {
    console.error('[worker-runner] failed to load job handlers:', err)
  }
}

interface CronSchedule {
  name: string
  intervalMs: number
  fn: () => Promise<void>
  timer: NodeJS.Timeout | null
}

class WorkerRunner {
  private pollTimer: NodeJS.Timeout | null = null
  private crons: CronSchedule[] = []
  private inflight = 0
  private started = false

  start(): void {
    if (this.started) return
    this.started = true

    // Register the 7 job handlers — their `registerWorker` calls are
    // side-effects of importing the modules. Async; first tick may run
    // before handlers are registered, in which case the dispatch falls
    // through to the `worker.no_handler` dead-letter path.
    loadHandlers()

    const pollMs = Number(process.env.WORKER_POLL_MS ?? DEFAULT_POLL_MS)
    this.pollTimer = setInterval(() => {
      this.tick().catch((err) => {
        console.error('[worker-runner] tick error:', err)
      })
    }, pollMs)
    this.pollTimer.unref?.()

    // Default cron schedules (only enqueues jobs — handlers do the work).
    this.registerCron(
      'notification-burst',
      { intervalMs: 30_000 },
      async () => {
        const queue = getQueue()
        await queue.enqueue('notification.send', {})
      },
    )
    this.registerCron(
      'recommendation-refresh',
      { intervalMs: 5 * 60_000 },
      async () => {
        const queue = getQueue()
        await queue.enqueue('recommendation.compute', {})
      },
    )
    this.registerCron(
      'reconciliation-sweep',
      { intervalMs: 15 * 60_000 },
      async () => {
        const queue = getQueue()
        await queue.enqueue('reconciliation.run', {})
      },
    )
    this.registerCron(
      'verification-expiry',
      { intervalMs: 60 * 60_000 },
      async () => {
        const queue = getQueue()
        await queue.enqueue('verification.expire.check', {})
      },
    )
    this.registerCron(
      'subscription-cycle',
      { intervalMs: 60 * 60_000 },
      async () => {
        const queue = getQueue()
        await queue.enqueue('subscription.cycle.process', {})
        await queue.enqueue('subscription.renewal.check', {})
      },
    )
    this.registerCron(
      'payment-intent-poll',
      { intervalMs: 5 * 60_000 },
      async () => {
        const queue = getQueue()
        await queue.enqueue('payment.intent.poll', {})
      },
    )
    this.registerCron(
      'integrity-sweep',
      { intervalMs: 24 * 60 * 60_000 },
      async () => {
        const queue = getQueue()
        await queue.enqueue('integrity.run', {})
      },
    )

    // Graceful drain on shutdown.
    registerShutdownTask('worker-runner', async () => {
      await this.stop()
    })

    console.log(
      `[worker-runner] started (pollMs=${pollMs}, crons=${this.crons.length}, jobTypes=${listJobTypes().length})`,
    )
  }

  async stop(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    for (const c of this.crons) {
      if (c.timer) {
        clearInterval(c.timer)
        c.timer = null
      }
    }
    // Wait up to 10s for in-flight jobs to finish.
    const deadline = Date.now() + DEFAULT_SHUTDOWN_TIMEOUT_MS
    while (this.inflight > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100))
    }
    this.started = false
  }

  /**
   * Register an additional cron schedule. Returns the schedule name so
   * callers can later remove it (not currently implemented).
   */
  registerCron(
    name: string,
    schedule: { intervalMs: number },
    fn: () => Promise<void>,
  ): string {
    const entry: CronSchedule = {
      name,
      intervalMs: schedule.intervalMs,
      fn,
      timer: null,
    }
    entry.timer = setInterval(() => {
      fn().catch((err) => {
        console.error(`[worker-runner] cron "${name}" error:`, err)
      })
    }, schedule.intervalMs)
    entry.timer.unref?.()
    this.crons.push(entry)
    return name
  }

  private async loadHandlers(): Promise<void> {
    // Delegated to the module-level `loadHandlers()` above. Kept for
    // future callers that want a per-instance refresh.
    await loadHandlers()
  }

  private async tick(): Promise<void> {
    if (isShuttingDown()) return
    const queue = getQueue()
    // Drain a small batch per tick to keep latency low.
    const BATCH = Number(process.env.WORKER_BATCH ?? 5)
    for (let i = 0; i < BATCH; i++) {
      const job = await queue.dequeue()
      if (!job) break
      this.inflight += 1
      try {
        await this.dispatch(job)
      } finally {
        this.inflight -= 1
      }
    }
  }

  private async dispatch(job: import('./queue').Job): Promise<void> {
    const handler = getWorkerHandler(job.type)
    if (!handler) {
      // No handler → dead-letter immediately so it doesn't clog the queue.
      await queueNack(job.id, `No handler registered for job type "${job.type}"`)
      auditLog({
        action: 'worker.no_handler',
        entityType: 'Job',
        entityId: job.id,
        actorId: null,
        outcome: 'failure',
        reason: `No handler for ${job.type}`,
        after: { jobType: job.type, payload: job.payload },
      }).catch(() => {
        /* swallow */
      })
      return
    }

    try {
      await handler(job.payload, {
        id: job.id,
        type: job.type,
        attempts: job.attempts,
        maxAttempts: job.maxAttempts,
        enqueuedAt: job.enqueuedAt,
      })
      await getQueue().ack(job.id)
    } catch (err: any) {
      const msg = err?.message ?? String(err)
      await queueNack(job.id, msg)
      console.error(
        `[worker-runner] job ${job.type} (id=${job.id}, attempt ${job.attempts}) failed:`,
        msg,
      )
    }
  }
}

async function queueNack(jobId: string, error: string): Promise<void> {
  try {
    await getQueue().nack(jobId, error)
  } catch {
    // swallow — best-effort
  }
}

export const workerRunner = new WorkerRunner()
