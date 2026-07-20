/**
 * Dev dashboard — server-side data fetch.
 *
 * Aggregates status from every subsystem the dev dashboard cares about.
 * Returns a single JSON object the client renders.
 *
 * Only callable in non-production + by an admin. The page route gates
 * on both — this route double-checks.
 */

import { NextResponse } from 'next/server'
import { requireAdmin, AuthError } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { getRedisClient } from '@/lib/redis/client'
import { getPoolStats } from '@/lib/db-pool'
import { workerRunner } from '@/lib/workers/runner'
import { getQueue } from '@/lib/workers/factory'

export const dynamic = 'force-dynamic'

export async function GET() {
  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json(
      { error: 'Dev dashboard is disabled in production' },
      { status: 404 },
    )
  }
  try {
    await requireAdmin()
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  // Run all subsystem checks in parallel for fast page load.
  const [
    dbCheck,
    redisCheck,
    poolStats,
    queueStats,
    workerStats,
    featureFlags,
    policies,
    recentWebhooks,
    recentAuditLogs,
    config,
  ] = await Promise.all([
    // DB check.
    (async () => {
      try {
        await db.$queryRaw`SELECT 1`
        return { ok: true as const, latencyMs: 0 }
      } catch (err: any) {
        return { ok: false as const, error: err?.message ?? String(err) }
      }
    })(),
    // Redis check.
    (async () => {
      try {
        const client = await getRedisClient()
        if (!client) return { ok: false as const, error: 'not configured (REDIS_URL empty)' }
        const start = Date.now()
        await client.ping()
        return { ok: true as const, latencyMs: Date.now() - start }
      } catch (err: any) {
        return { ok: false as const, error: err?.message ?? String(err) }
      }
    })(),
    // Pool stats.
    getPoolStats().catch((err: any) => ({
      error: err?.message ?? String(err),
    })),
    // Queue stats.
    (async () => {
      try {
        const queue = getQueue()
        const size = await queue.size()
        return { provider: queue.name, size }
      } catch (err: any) {
        return { error: err?.message ?? String(err) }
      }
    })(),
    // Worker stats.
    (async () => {
      try {
        const { stats, workers, jobTypes, crons } = await workerRunner.getStats()
        return { stats, workers, jobTypes, crons }
      } catch (err: any) {
        return { error: err?.message ?? String(err) }
      }
    })(),
    // Feature flags (top 20 by name).
    db.featureFlag
      .findMany({ take: 20, orderBy: { key: 'asc' } })
      .catch(() => []),
    // Policies (top 20 by category).
    db.policy
      .findMany({ take: 20, orderBy: { category: 'asc' } })
      .catch(() => []),
    // Recent webhook events (last 10).
    db.webhookEvent
      .findMany({ take: 10, orderBy: { receivedAt: 'desc' } })
      .catch(() => []),
    // Recent audit logs (last 10).
    db.auditLog
      .findMany({
        take: 10,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          actorId: true,
          outcome: true,
          reason: true,
          createdAt: true,
        },
      })
      .catch(() => []),
    // App config (singleton).
    db.appConfig
      .findUnique({ where: { id: 'singleton' } })
      .catch(() => null),
  ])

  return NextResponse.json({
    generatedAt: new Date().toISOString(),
    nodeEnv: process.env.NODE_ENV,
    demoEnvironment: process.env.DEMO_ENVIRONMENT === 'true',
    checks: {
      db: dbCheck,
      redis: redisCheck,
    },
    poolStats,
    queueStats,
    workerStats,
    featureFlags,
    policies,
    recentWebhooks,
    recentAuditLogs,
    config,
    links: {
      prismaStudio: '/api/studio',
      apiDocs: '/api-doc',
      redoc: '/redoc',
      mailhog: 'http://localhost:8025',
      health: '/api/health',
      readiness: '/api/readiness',
      metrics: '/api/metrics',
      queue: '/api/admin/queue',
    },
  })
}
