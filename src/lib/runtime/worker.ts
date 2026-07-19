/**
 * Background worker bootstrap.
 *
 * Coordinates two background subsystems:
 *   1. The transactional-outbox dispatcher (drains `OutboxEvent` rows and
 *      fans them out to registered handlers). Idempotent — multiple
 *      processes can run concurrently.
 *   2. The WorkerRunner (polls the job queue + runs cron-scheduled jobs
 *      for reconciliation, notifications, subscription cycles, etc.).
 *
 * Both are started here so the existing `src/instrumentation.ts` doesn't
 * need to change. The runner is guarded by `WORKER_MODE`:
 *   - default        — start both in the same process (dev / small deploys)
 *   - `WORKER_MODE=worker` — run ONLY background work (a dedicated worker
 *     container; HTTP traffic is served by a separate fleet).
 *   - `WORKER_MODE=false`   — disable background work entirely (e.g. for
 *     serverless / preview deploys where DB-driven workers can't run).
 *
 * The worker is registered via the Next.js instrumentation hook
 * (`src/instrumentation.ts`).
 */

import { eventBus } from '@/lib/events/bus'
import { registerCoreHandlers } from '@/lib/events/handlers'
import { registerShutdownTask, isShuttingDown } from '@/lib/runtime/shutdown'
import { workerRunner } from '@/lib/workers/runner'

let started = false
let timer: NodeJS.Timeout | null = null

const TICK_MS = Number(process.env.WORKER_TICK_MS ?? 5_000)
const BATCH = Number(process.env.WORKER_BATCH ?? 50)

export function startBackgroundWorkers(): void {
  if (started) return
  started = true

  // Wire up the cross-aggregate handlers (idempotent — no-op if already
  // registered in this process).
  try {
    registerCoreHandlers()
  } catch (err) {
    console.error('[worker] failed to register core handlers:', err)
  }

  // Drain the outbox on a fixed cadence. The dispatcher is safe to call
  // concurrently and from multiple processes.
  timer = setInterval(async () => {
    if (isShuttingDown()) return
    try {
      const processed = await eventBus.dispatchPending(BATCH)
      if (processed > 0) {
        console.debug(`[worker] dispatched ${processed} outbox events`)
      }
    } catch (err) {
      // Don't let a transient DB error kill the worker — just log and retry
      // on the next tick.
      console.error('[worker] dispatch error:', err)
    }
  }, TICK_MS)

  // Don't keep the event loop alive solely for the worker timer — Next.js
  // request handlers should keep the process alive while serving traffic.
  timer.unref?.()

  // Register a drain task so a graceful SIGTERM waits for the current tick
  // to finish before exiting.
  registerShutdownTask('background-worker', async () => {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    // One last drain attempt so any in-flight outbox events are processed
    // before the process exits.
    try {
      await eventBus.dispatchPending(BATCH)
    } catch {
      // swallow — best-effort
    }
    // Stop the worker runner (cron loops + in-flight job drain).
    try {
      await workerRunner.stop()
    } catch {
      // swallow — best-effort
    }
  })

  // Start the WorkerRunner — polls the job queue + runs the cron
  // schedules for the 7 background workers (reconciliation, notification,
  // recommendation, verification-expiry, subscription-cycle, payment-poll,
  // media-processing).
  try {
    workerRunner.start()
  } catch (err) {
    console.error('[worker] failed to start WorkerRunner:', err)
  }

  console.log(
    `[worker] background workers started (tick=${TICK_MS}ms, batch=${BATCH})`,
  )
}

/** Stop the background worker (used in tests / explicit shutdown). */
export async function stopBackgroundWorkers(): Promise<void> {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  try {
    await workerRunner.stop()
  } catch {
    // swallow
  }
  started = false
}
