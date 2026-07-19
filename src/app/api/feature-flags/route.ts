/**
 * Client Feature Flags API — bulk resolve.
 *
 * Route:
 *   GET /api/feature-flags?keys=a,b,c&userId=X&role=Y&country=GH
 *
 * Returns:
 *   { flags: { a: true, b: false, c: true } }
 *
 * Auth: requires an authenticated session (the flags resolved depend on
 * the user's id / role / country — anonymous users get the global
 * baseline state).
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { getCurrentUser, AuthError } from '@/lib/auth/session'
import { featureFlags } from '@/lib/feature-flags'
import { logger } from '@/lib/observability/logger'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  let user
  try {
    user = await getCurrentUser()
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Auth failed' },
      { status },
    )
  }

  const url = new URL(req.url)
  const keysParam = url.searchParams.get('keys') ?? ''
  const keys = keysParam
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)

  if (keys.length === 0) {
    return NextResponse.json({ flags: {} })
  }

  // Context for resolution. Prefer the URL query (admin / debug) but
  // fall back to the authenticated session. Anonymous callers get the
  // global baseline.
  const ctx = user
    ? {
        userId: url.searchParams.get('userId') ?? user.id,
        role: url.searchParams.get('role') ?? user.role,
        country: url.searchParams.get('country') ?? undefined,
        appVersion: url.searchParams.get('appVersion') ?? undefined,
      }
    : undefined

  try {
    const flags: Record<string, boolean> = {}
    await Promise.all(
      keys.map(async (k) => {
        try {
          flags[k] = await featureFlags.isEnabled(k, ctx)
        } catch (e) {
          logger.warn('[feature-flags] resolve failed', {
            key: k,
            error: e instanceof Error ? e.message : String(e),
          })
          flags[k] = false
        }
      }),
    )
    return NextResponse.json({ flags })
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Resolution failed' },
      { status: 500 },
    )
  }
}
