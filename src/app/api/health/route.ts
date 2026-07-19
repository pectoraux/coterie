/**
 * Liveness probe.
 *
 * Returns 200 as soon as the Next.js process is accepting requests. Does
 * NOT touch the database — use /api/readiness for that.
 *
 * Wired into:
 *   - Dockerfile HEALTHCHECK
 *   - docker-compose `app.healthcheck`
 *   - scripts/healthcheck.sh
 */
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json(
    {
      status: 'ok',
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
    { status: 200 },
  )
}
