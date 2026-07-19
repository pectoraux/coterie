/**
 * PaySwap health check endpoint.
 *
 * Route: `GET /api/admin/payswap-health`
 *
 * Admin-only. Calls `PaySwapClient.healthCheck()` (which pings PaySwap's
 * `/health` endpoint with a 5-second timeout, no retries) and returns the
 * result alongside the resolved environment + API URL. Used by the admin
 * operations dashboard to surface PaySwap reachability at a glance.
 *
 * Returns:
 *   200 — `{ ok, latencyMs, environment, apiUrl, configured }`
 *   401 — not authenticated
 *   403 — lacks `admin.audit.view` permission
 *   503 — PaySwap env vars missing (`configured: false`)
 *
 * The `ok` flag reflects whether PaySwap's `/health` endpoint returned 2xx.
 * `latencyMs` is the round-trip time of the probe. Even when `ok=false` the
 * route returns 200 (with `ok: false`) so the dashboard can render a red
 * badge rather than an error toast — the admin needs to SEE the failure,
 * not be blocked by it.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import {
  createPaySwapClient,
  isPaySwapConfigured,
  PaySwapNotConfiguredError,
} from '@/infrastructure/payments/payswap'

export const dynamic = 'force-dynamic'

export async function GET() {
  // Admin-only — any role with the audit-view permission can read this.
  try {
    await requirePermission('admin.audit.view')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  // If PaySwap env vars aren't set, short-circuit with `configured: false`
  // so the dashboard can show "not configured" instead of "unreachable".
  if (!isPaySwapConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        environment: null,
        apiUrl: null,
        latencyMs: 0,
        error: 'PaySwap env vars missing (PAYSWAP_API_KEY / PAYSWAP_API_URL).',
      },
      { status: 200 },
    )
  }

  try {
    const client = createPaySwapClient()
    const config = client.getConfig()
    const { ok, latencyMs } = await client.healthCheck()
    return NextResponse.json(
      {
        ok,
        configured: true,
        environment: config.environment,
        apiUrl: config.apiUrl,
        latencyMs,
      },
      { status: 200 },
    )
  } catch (err) {
    if (err instanceof PaySwapNotConfiguredError) {
      return NextResponse.json(
        {
          ok: false,
          configured: false,
          environment: null,
          apiUrl: null,
          latencyMs: 0,
          error: err.message,
        },
        { status: 200 },
      )
    }
    console.error(
      '[admin/payswap-health] unexpected error:',
      err instanceof Error ? err.message : err,
    )
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        environment: null,
        apiUrl: null,
        latencyMs: 0,
        error:
          err instanceof Error ? err.message : 'Unknown error during health check.',
      },
      { status: 200 },
    )
  }
}
