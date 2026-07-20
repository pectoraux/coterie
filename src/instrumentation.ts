/**
 * Next.js instrumentation hook.
 *
 * Runs once per server process at boot, BEFORE any request is served. Used
 * to:
 *   1. Register graceful shutdown handlers (SIGTERM/SIGINT).
 *   2. Start the background outbox dispatcher + scheduled jobs (unless
 *      explicitly disabled via WORKER_MODE='false').
 *
 * In a horizontally-scaled deployment, set `WORKER_MODE=true` on dedicated
 * worker containers so they ONLY run background work (no HTTP traffic).
 *
 * The body is gated on `NEXT_RUNTIME === 'nodejs'` so the Edge runtime
 * skips it entirely. The dynamic imports below are conditional on that
 * check; Turbopack respects the `process.env.NEXT_RUNTIME` guard and does
 * not pull the Node-only modules into the Edge instrumentation bundle.
 *
 * See: https://nextjs.org/docs/app/api-reference/file-conventions/instrumentation
 */

export async function register(): Promise<void> {
  // Only run on the Node.js runtime — the Edge runtime cannot host
  // background workers, signal handlers, or the Prisma client.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  // Skip during the production build phase.
  if (process.env.NEXT_PHASE === 'phase-production-build') return

  // Validate environment variables on startup. In production, missing
  // required vars cause a hard exit with a clear message.
  const { validateOrExit } = await import('./lib/config/env-validation')
  validateOrExit()

  // Graceful shutdown is always registered (cheap, no-op until a signal
  // arrives). Dynamic import keeps the Prisma client + Node APIs out of
  // any bundle that doesn't actually execute this code path.
  const { registerShutdownHandlers } = await import('./lib/runtime/shutdown')
  registerShutdownHandlers()

  // Background workers default to ON. Set WORKER_MODE=false to disable.
  if (process.env.WORKER_MODE === 'false') return

  const { startBackgroundWorkers } = await import('./lib/runtime/worker')
  startBackgroundWorkers()

  // AI agents are registered lazily on first API call to /api/ai/agent
  // (not at boot) to avoid import chain issues during instrumentation.
}
