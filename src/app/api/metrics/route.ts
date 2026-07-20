/**
 * Prometheus metrics endpoint.
 *
 * GET /api/metrics → text/plain; version=0.0.4 (the Prometheus exposition
 * format). Scrape this from Prometheus / Grafana Agent / Alloy:
 *
 *   scrape_configs:
 *     - job_name: 'coterie'
 *       metrics_path: /api/metrics
 *       static_configs:
 *         - targets: ['coterie.internal:3000']
 *
 * The endpoint is unauthenticated by design — restrict access at the
 * network layer (ingress allow-list, mTLS, etc.). The body only ever
 * contains numeric metrics + label values; no PII is exposed.
 *
 * This route is marked `force-dynamic` + `runtime='nodejs'` so the
 * metrics registry (a process-wide in-memory singleton) is always fresh.
 */

import { NextResponse } from 'next/server'
import { metrics } from '@/lib/observability/metrics'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * GET /api/metrics → Prometheus exposition format.
 *
 * Always returns 200 — even an empty registry is a valid scrape result.
 */
export async function GET() {
  const body = metrics.getMetrics()
  return new NextResponse(body, {
    status: 200,
    headers: {
      // `version=0.0.4` is the canonical exposition format version tag.
      'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
      // Prom scrape interval is typically 15-60s — never cache so a
      // scrape always reflects the current in-memory registry.
      'Cache-Control': 'no-store',
    },
  })
}
