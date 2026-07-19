/**
 * Graceful shutdown for the Coterie server.
 *
 * Registers SIGTERM/SIGINT handlers that:
 *   1. Stop accepting new requests (Next.js standalone server closes its
 *      HTTP server automatically when the process receives SIGTERM; we
 *      only need to orchestrate the drain).
 *   2. Drain in-flight background work (outbox dispatcher, scheduled jobs).
 *   3. Close the Prisma Client connection (releases the connection pool).
 *   4. Exit cleanly.
 *
 * The shutdown is idempotent — once a shutdown has begun, subsequent signals
 * force-exit immediately (so a stuck drain can always be killed with a
 * second Ctrl-C).
 *
 * This module is safe to import from the Next.js instrumentation hook
 * (`src/instrumentation.ts`); it only touches Node built-ins + the Prisma
 * Client, never React or the request path.
 */

import { db } from '@/lib/db'

const SHUTDOWN_TIMEOUT_MS = Number(process.env.SHUTDOWN_TIMEOUT_MS ?? 25_000)

let shuttingDown = false
let registered = false

interface ShutdownTask {
  name: string
  fn: () => Promise<void>
}

const tasks: ShutdownTask[] = []

/** Register a cleanup task to run during shutdown (FIFO order). */
export function registerShutdownTask(name: string, fn: () => Promise<void>): void {
  tasks.push({ name, fn })
}

/** Returns true once shutdown has started. */
export function isShuttingDown(): boolean {
  return shuttingDown
}

async function drain(timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (const t of tasks) {
    const remaining = Math.max(0, deadline - Date.now())
    if (remaining === 0) break
    try {
      await Promise.race([
        t.fn(),
        new Promise<void>((_, reject) =>
          setTimeout(() => reject(new Error(`task '${t.name}' timed out`)), remaining),
        ),
      ])
    } catch (err) {
      // Log and continue — we want to attempt every cleanup task even if one
      // hangs or throws.
      console.error(`[shutdown] task '${t.name}' failed:`, err)
    }
  }

  // Always close the DB connection pool, even if other tasks failed.
  try {
    await db.$disconnect()
  } catch (err) {
    console.error('[shutdown] prisma $disconnect failed:', err)
  }
}

function handle(signal: string): void {
  console.log(`\n[shutdown] received ${signal}, draining...`)
  if (shuttingDown) {
    console.log('[shutdown] already in progress — forcing exit')
    process.exit(1)
  }
  shuttingDown = true

  // Hard exit if the drain takes too long (the orchestrator will SIGKILL
  // anyway, but this makes local behaviour predictable).
  const killTimer = setTimeout(() => {
    console.error('[shutdown] drain timed out — forcing exit')
    process.exit(1)
  }, SHUTDOWN_TIMEOUT_MS)
  killTimer.unref?.()

  drain(SHUTDOWN_TIMEOUT_MS - 500)
    .then(() => {
      console.log('[shutdown] drain complete — exiting')
      process.exit(0)
    })
    .catch((err) => {
      console.error('[shutdown] drain errored:', err)
      process.exit(1)
    })
}

/**
 * Register the SIGTERM/SIGINT handlers. Safe to call multiple times —
 * subsequent calls are no-ops.
 */
export function registerShutdownHandlers(): void {
  if (registered) return
  registered = true
  process.on('SIGTERM', () => handle('SIGTERM'))
  process.on('SIGINT', () => handle('SIGINT'))
  // unhandledRejection / uncaughtException: log loudly but don't crash
  // immediately — let the next request fail naturally so we have a chance
  // to drain. (Crashing on first error is too aggressive in long-running
  // Node processes.)
  process.on('unhandledRejection', (reason) => {
    console.error('[shutdown] unhandledRejection:', reason)
  })
}
