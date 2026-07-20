/**
 * Readiness probe.
 *
 * Returns 200 only when the app can serve real traffic — i.e. the database
 * is reachable AND the storage provider responds. Use this as the
 * Kubernetes / Cloud Run / load-balancer readiness gate so traffic is not
 * routed to a pod whose DB connection or storage backend is broken.
 *
 * Distinguishes liveness (/api/health) from readiness:
 *   - Liveness  = "the process is up"           → restart me if I fail
 *   - Readiness = "I can handle requests now"   → stop sending traffic if I fail
 *
 * Checks:
 *   - `db`      — `SELECT 1` round-trip.
 *   - `storage` — instantiate the configured provider + call `list('')`
 *                 with limit=1. For local storage this is a directory
 *                 stat; for S3/GCS/Firebase it's a ListObjects call.
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getStorageProvider } from '@/lib/storage/registry'

export const dynamic = 'force-dynamic'

export async function GET() {
  const started = Date.now()
  const checks: Record<string, 'ok' | 'fail'> = {}
  const errors: Record<string, string> = {}

  // DB check.
  try {
    await db.$queryRaw`SELECT 1`
    checks.db = 'ok'
  } catch (err) {
    checks.db = 'fail'
    errors.db = err instanceof Error ? err.message : String(err)
    console.error('[readiness] DB check failed:', err)
  }

  // Storage check — best-effort; if the provider isn't reachable, mark
  // unready (503) but still return DB status so an operator can see what
  // broke.
  try {
    const storage = getStorageProvider()
    await storage.list('', { limit: 1 })
    checks.storage = 'ok'
  } catch (err) {
    checks.storage = 'fail'
    errors.storage = err instanceof Error ? err.message : String(err)
    console.error('[readiness] storage check failed:', err)
  }

  const ready = Object.values(checks).every((v) => v === 'ok')
  return NextResponse.json(
    {
      status: ready ? 'ready' : 'unready',
      checks,
      ...(Object.keys(errors).length > 0 ? { errors } : {}),
      latencyMs: Date.now() - started,
      timestamp: new Date().toISOString(),
    },
    { status: ready ? 200 : 503 },
  )
}
