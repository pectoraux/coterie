/**
 * GET /api/developer/usage — usage metrics for the developer's API keys.
 *
 * Returns:
 *   - Total request count + average response time over the window.
 *   - Breakdown by endpoint.
 *   - Breakdown by status code.
 *   - Breakdown by API key.
 *   - Recent request samples (last 100).
 *
 * Query params:
 *   - from   ISO timestamp (default: 24h ago)
 *   - to     ISO timestamp (default: now)
 *   - apiKeyId  restrict to a single key
 *
 * Auth: requires a signed-in user with an APPROVED developer account.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { requireUser, AuthError } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

const DAY_MS = 24 * 60 * 60 * 1000

export async function GET(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const developer = await db.developer.findFirst({
      where: { userId: me.id },
      orderBy: { createdAt: 'desc' },
    })
    if (!developer) {
      return NextResponse.json(
        { error: 'You do not have a developer account.', requestId },
        { status: 404 },
      )
    }
    if (developer.status !== 'approved') {
      return NextResponse.json(
        { error: `Developer account is ${developer.status}.`, requestId },
        { status: 403 },
      )
    }

    const url = new URL(req.url, 'http://localhost')
    const from = url.searchParams.get('from')
      ? new Date(url.searchParams.get('from')!)
      : new Date(Date.now() - DAY_MS)
    const to = url.searchParams.get('to') ? new Date(url.searchParams.get('to')!) : new Date()
    const apiKeyId = url.searchParams.get('apiKeyId') || undefined

    if (from.getTime() > to.getTime()) {
      return NextResponse.json(
        { error: '`from` must be earlier than `to`.', requestId },
        { status: 400 },
      )
    }

    const where = {
      developerId: developer.id,
      createdAt: { gte: from, lte: to },
      ...(apiKeyId ? { apiKeyId } : {}),
    }

    const [samples, allRows] = await Promise.all([
      db.usageMetric.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          apiKeyId: true,
          endpoint: true,
          method: true,
          statusCode: true,
          responseTimeMs: true,
          createdAt: true,
        },
      }),
      db.usageMetric.findMany({
        where,
        select: {
          endpoint: true,
          method: true,
          statusCode: true,
          responseTimeMs: true,
          apiKeyId: true,
        },
      }),
    ])

    const totalCount = allRows.length
    const totalResponseTime = allRows.reduce((s, r) => s + r.responseTimeMs, 0)
    const avgResponseTime = totalCount > 0 ? Math.round(totalResponseTime / totalCount) : 0

    const byEndpoint = new Map<string, { count: number; avgMs: number; errors: number }>()
    const byStatus = new Map<number, number>()
    const byKey = new Map<string, number>()
    for (const r of allRows) {
      const ep = `${r.method} ${r.endpoint}`
      const cur = byEndpoint.get(ep) ?? { count: 0, avgMs: 0, errors: 0 }
      cur.count += 1
      cur.avgMs += r.responseTimeMs
      if (r.statusCode >= 400) cur.errors += 1
      byEndpoint.set(ep, cur)
      byStatus.set(r.statusCode, (byStatus.get(r.statusCode) ?? 0) + 1)
      if (r.apiKeyId) byKey.set(r.apiKeyId, (byKey.get(r.apiKeyId) ?? 0) + 1)
    }

    return NextResponse.json({
      requestId,
      window: {
        from: from.toISOString(),
        to: to.toISOString(),
      },
      summary: {
        totalRequests: totalCount,
        avgResponseTimeMs: avgResponseTime,
        errorRate:
          totalCount > 0
            ? Number(((sumErrors(byEndpoint) / totalCount) * 100).toFixed(2))
            : 0,
      },
      byEndpoint: [...byEndpoint.entries()].map(([ep, v]) => ({
        endpoint: ep,
        count: v.count,
        avgMs: v.count > 0 ? Math.round(v.avgMs / v.count) : 0,
        errors: v.errors,
      })),
      byStatus: [...byStatus.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([status, count]) => ({ status, count })),
      byApiKey: [...byKey.entries()].map(([keyId, count]) => ({ apiKeyId: keyId, count })),
      recent: samples.map((s) => ({
        ...s,
        createdAt: s.createdAt.toISOString(),
      })),
    })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    console.error('[GET /api/developer/usage]', e)
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Internal error', requestId },
      { status },
    )
  }
}

function sumErrors(map: Map<string, { errors: number }>): number {
  let total = 0
  for (const v of map.values()) total += v.errors
  return total
}
