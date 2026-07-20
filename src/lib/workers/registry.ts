/**
 * Worker registry — maps job types to handler functions.
 *
 * Each background worker module (e.g. `notification-worker.ts`) calls
 * `registerWorker(jobType, handler)` once at boot. The {@link WorkerRunner}
 * consults this registry to dispatch dequeued jobs.
 *
 * Server-only.
 */

export type JobHandler = (payload: unknown, job: JobMeta) => Promise<void>

export interface JobMeta {
  id: string
  type: string
  attempts: number
  maxAttempts: number
  enqueuedAt: Date
}

const handlers = new Map<string, JobHandler>()

/**
 * Register a handler for a job type. Idempotent — subsequent calls for the
 * same `jobType` replace the handler. Throws if `jobType` is empty.
 */
export function registerWorker(jobType: string, handler: JobHandler): void {
  if (!jobType) throw new Error('registerWorker: jobType is required')
  handlers.set(jobType, handler)
}

/** Returns the handler for the given job type, or `undefined`. */
export function getWorkerHandler(jobType: string): JobHandler | undefined {
  return handlers.get(jobType)
}

/** Returns all registered job types (for diagnostics). */
export function listJobTypes(): string[] {
  return Array.from(handlers.keys())
}

/** Test-only — wipe all registrations. */
export function clearWorkers(): void {
  handlers.clear()
}

// Side-effect imports — registers the 7 background workers. Importing this
// module is enough to ensure all handlers are registered; the `WorkerRunner`
// does NOT need to call this explicitly.
// (Lazy-imported via `await import()` in the runner to keep this module
// side-effect free for callers that only need the registry types.)
export const JOB_MODULES = [
  './jobs/payment-webhook-worker',
  './jobs/subscription-cycle-worker',
  './jobs/notification-worker',
  './jobs/recommendation-worker',
  './jobs/media-processing-worker',
  './jobs/verification-expiry-worker',
  './jobs/reconciliation-worker',
  './jobs/integrity-worker',
] as const
