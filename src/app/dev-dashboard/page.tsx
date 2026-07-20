/**
 * Dev dashboard — operator overview of every subsystem.
 *
 * Dev-only (NODE_ENV !== 'production') + admin-only. Shows:
 *   - DB + Redis + pool status
 *   - Queue depth + worker heartbeat
 *   - Feature flags (read-only)
 *   - Policies (read-only)
 *   - Recent webhook events
 *   - Recent audit logs
 *   - Quick links (Prisma Studio, API docs, MailHog, health checks)
 *
 * The page polls `/api/dev-dashboard` (the route handler) every 10s for
 * fresh data. No client-side mutations — use the existing admin
 * views (`/api/admin/...`) for that.
 */

'use client'

import { useEffect, useState, useCallback } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Activity,
  Database,
  Server,
  Flag,
  Settings,
  Webhook,
  FileText,
  ExternalLink,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react'

interface DevDashboardData {
  generatedAt: string
  nodeEnv: string
  demoEnvironment: boolean
  checks: {
    db: { ok: boolean; latencyMs?: number; error?: string }
    redis: { ok: boolean; latencyMs?: number; error?: string }
  }
  poolStats: {
    config: {
      provider: string
      connectionLimit: number | null
      poolTimeoutSec: number | null
      pgbouncer: boolean
      maskedUrl: string
    }
    activeQueries: number | null
    idleConnections: number | null
    totalConnections: number | null
    maxConnections: number | null
    prismaVersion: string | null
    error?: string
  }
  queueStats: { provider: string; size: number; error?: string }
  workerStats: {
    stats?: { pending: number; active: number; delayed: number; failed: number; deadLettered: number }
    workers?: Array<{ name: string; running: boolean; lastRun: string | null; lastError: string | null; runs: number; failures: number }>
    jobTypes?: string[]
    crons?: Array<{ name: string; intervalMs: number; lastRun: string | null }>
    error?: string
  }
  featureFlags: Array<{ id: string; key: string; enabled: boolean; rolloutPct: number }>
  policies: Array<{ id: string; key: string; category: string; type: string; value: string | null; defaultValue: string }>
  recentWebhooks: Array<{ id: string; eventType: string; provider: string; processed: boolean; stale: boolean; receivedAt: string }>
  recentAuditLogs: Array<{ id: string; action: string; entityType: string; entityId: string; actorId: string | null; outcome: string; reason: string | null; createdAt: string }>
  config: Record<string, unknown> | null
  links: Record<string, string>
}

function StatusBadge({ ok, label }: { ok: boolean; label?: string }) {
  return (
    <Badge variant={ok ? 'default' : 'destructive'} className="gap-1">
      {ok ? <CheckCircle2 className="h-3 w-3" /> : <AlertCircle className="h-3 w-3" />}
      {label ?? (ok ? 'OK' : 'FAIL')}
    </Badge>
  )
}

function timeAgo(iso: string | null): string {
  if (!iso) return '—'
  const diff = Date.now() - new Date(iso).getTime()
  if (diff < 60_000) return `${Math.round(diff / 1000)}s ago`
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`
  return `${Math.round(diff / 3_600_000)}h ago`
}

export default function DevDashboardPage() {
  const [data, setData] = useState<DevDashboardData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/dev-dashboard', { cache: 'no-store' })
      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: res.statusText }))
        throw new Error(body.error || `HTTP ${res.status}`)
      }
      setData(await res.json())
      setError(null)
    } catch (err: any) {
      setError(err?.message ?? String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
    const id = setInterval(load, 10_000)
    return () => clearInterval(id)
  }, [load])

  if (loading && !data) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-8">
        <AlertCircle className="h-10 w-10 text-destructive" />
        <h1 className="text-xl font-semibold">Dev Dashboard unavailable</h1>
        <p className="text-muted-foreground">{error}</p>
        <Button onClick={load} variant="outline">
          <RefreshCw className="mr-2 h-4 w-4" /> Retry
        </Button>
      </div>
    )
  }

  if (!data) return null

  return (
    <main className="min-h-screen bg-muted/30 p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold">
              <Activity className="h-6 w-6" /> Dev Dashboard
            </h1>
            <p className="text-sm text-muted-foreground">
              Generated {new Date(data.generatedAt).toLocaleTimeString()} ·{' '}
              <Badge variant="outline">{data.nodeEnv}</Badge>
              {data.demoEnvironment && <Badge variant="secondary" className="ml-1">demo</Badge>}
            </p>
          </div>
          <Button onClick={load} variant="outline" size="sm">
            <RefreshCw className="mr-2 h-4 w-4" /> Refresh
          </Button>
        </header>

        {/* Status cards */}
        <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2"><Database className="h-4 w-4" /> Database</span>
                <StatusBadge ok={data.checks.db.ok} />
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {data.checks.db.ok ? (
                <span>{data.checks.db.latencyMs}ms · {data.poolStats.config.provider}</span>
              ) : (
                <span className="text-destructive">{data.checks.db.error}</span>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2"><Server className="h-4 w-4" /> Redis</span>
                <StatusBadge ok={data.checks.redis.ok} />
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {data.checks.redis.ok ? (
                <span>{data.checks.redis.latencyMs}ms</span>
              ) : (
                <span className="text-destructive">{data.checks.redis.error}</span>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2"><Activity className="h-4 w-4" /> Queue</span>
                <StatusBadge ok={!data.queueStats.error} />
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {data.queueStats.error ? (
                <span className="text-destructive">{data.queueStats.error}</span>
              ) : (
                <span>{data.queueStats.provider} · {data.queueStats.size} jobs</span>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2"><Server className="h-4 w-4" /> Workers</span>
                <StatusBadge ok={!data.workerStats.error} />
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {data.workerStats.error ? (
                <span className="text-destructive">{data.workerStats.error}</span>
              ) : (
                <span>
                  {(data.workerStats.workers ?? []).filter((w) => w.running).length} running ·{' '}
                  {data.workerStats.stats?.deadLettered ?? 0} dead-lettered
                </span>
              )}
            </CardContent>
          </Card>
        </section>

        {/* Pool + Queue stats */}
        <section className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Connection pool</CardTitle>
            </CardHeader>
            <CardContent className="text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div><span className="text-muted-foreground">Provider:</span> {data.poolStats.config.provider}</div>
                <div><span className="text-muted-foreground">Limit:</span> {data.poolStats.config.connectionLimit ?? 'default'}</div>
                <div><span className="text-muted-foreground">Active:</span> {data.poolStats.activeQueries ?? '—'}</div>
                <div><span className="text-muted-foreground">Idle:</span> {data.poolStats.idleConnections ?? '—'}</div>
                <div><span className="text-muted-foreground">Total:</span> {data.poolStats.totalConnections ?? '—'}</div>
                <div><span className="text-muted-foreground">Max (server):</span> {data.poolStats.maxConnections ?? '—'}</div>
                <div><span className="text-muted-foreground">PgBouncer:</span> {data.poolStats.config.pgbouncer ? 'yes' : 'no'}</div>
                <div><span className="text-muted-foreground">Prisma:</span> {data.poolStats.prismaVersion ?? '—'}</div>
              </div>
              <div className="mt-2 truncate text-muted-foreground">{data.poolStats.config.maskedUrl}</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Worker stats</CardTitle>
            </CardHeader>
            <CardContent className="text-xs">
              {data.workerStats.stats ? (
                <div className="grid grid-cols-3 gap-2">
                  <div><span className="text-muted-foreground">Pending:</span> {data.workerStats.stats.pending}</div>
                  <div><span className="text-muted-foreground">Active:</span> {data.workerStats.stats.active}</div>
                  <div><span className="text-muted-foreground">Delayed:</span> {data.workerStats.stats.delayed}</div>
                  <div><span className="text-muted-foreground">Failed:</span> {data.workerStats.stats.failed}</div>
                  <div><span className="text-muted-foreground">Dead-letter:</span> {data.workerStats.stats.deadLettered}</div>
                  <div><span className="text-muted-foreground">Job types:</span> {(data.workerStats.jobTypes ?? []).length}</div>
                </div>
              ) : (
                <span className="text-muted-foreground">{data.workerStats.error ?? 'No data'}</span>
              )}
            </CardContent>
          </Card>
        </section>

        {/* Workers table */}
        {data.workerStats.workers && data.workerStats.workers.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Worker handlers</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="max-h-72 overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Runs</TableHead>
                      <TableHead>Failures</TableHead>
                      <TableHead>Last run</TableHead>
                      <TableHead>Last error</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.workerStats.workers.map((w) => (
                      <TableRow key={w.name}>
                        <TableCell className="font-mono text-xs">{w.name}</TableCell>
                        <TableCell><StatusBadge ok={w.running} label={w.running ? 'running' : 'idle'} /></TableCell>
                        <TableCell>{w.runs}</TableCell>
                        <TableCell>{w.failures}</TableCell>
                        <TableCell className="text-xs">{timeAgo(w.lastRun)}</TableCell>
                        <TableCell className="max-w-48 truncate text-xs text-destructive">{w.lastError ?? '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Feature flags + policies */}
        <section className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm"><Flag className="h-4 w-4" /> Feature flags ({data.featureFlags.length})</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="max-h-72 overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Key</TableHead>
                      <TableHead>State</TableHead>
                      <TableHead>Rollout</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.featureFlags.map((f) => (
                      <TableRow key={f.id}>
                        <TableCell className="font-mono text-xs">{f.key}</TableCell>
                        <TableCell><StatusBadge ok={f.enabled} label={f.enabled ? 'on' : 'off'} /></TableCell>
                        <TableCell>{f.rolloutPct}%</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm"><Settings className="h-4 w-4" /> Policies ({data.policies.length})</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="max-h-72 overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Key</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Value</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.policies.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="font-mono text-xs">{p.key}</TableCell>
                        <TableCell className="text-xs">{p.category}</TableCell>
                        <TableCell className="max-w-32 truncate font-mono text-xs">{p.value ?? p.defaultValue}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </section>

        {/* Webhooks + audit logs */}
        <section className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm"><Webhook className="h-4 w-4" /> Recent webhooks</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="max-h-72 overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Event</TableHead>
                      <TableHead>Provider</TableHead>
                      <TableHead>State</TableHead>
                      <TableHead>Received</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.recentWebhooks.length === 0 ? (
                      <TableRow><TableCell colSpan={4} className="text-muted-foreground">No webhook events</TableCell></TableRow>
                    ) : (
                      data.recentWebhooks.map((w) => (
                        <TableRow key={w.id}>
                          <TableCell className="font-mono text-xs">{w.eventType}</TableCell>
                          <TableCell className="text-xs">{w.provider}</TableCell>
                          <TableCell>
                            <Badge variant={w.processed ? 'default' : w.stale ? 'secondary' : 'destructive'}>
                              {w.processed ? 'processed' : w.stale ? 'stale' : 'pending'}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs">{timeAgo(w.receivedAt)}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm"><FileText className="h-4 w-4" /> Recent audit logs</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="max-h-72 overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Action</TableHead>
                      <TableHead>Outcome</TableHead>
                      <TableHead>When</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.recentAuditLogs.length === 0 ? (
                      <TableRow><TableCell colSpan={3} className="text-muted-foreground">No audit logs</TableCell></TableRow>
                    ) : (
                      data.recentAuditLogs.map((l) => (
                        <TableRow key={l.id}>
                          <TableCell className="font-mono text-xs">{l.action}</TableCell>
                          <TableCell>
                            <Badge variant={l.outcome === 'success' ? 'default' : 'destructive'}>{l.outcome}</Badge>
                          </TableCell>
                          <TableCell className="text-xs">{timeAgo(l.createdAt)}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </section>

        {/* Quick links */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Quick links</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {Object.entries(data.links).map(([k, v]) => (
                <Button key={k} asChild variant="outline" size="sm">
                  <a href={v} target="_blank" rel="noopener noreferrer">
                    {k} <ExternalLink className="ml-1 h-3 w-3" />
                  </a>
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </main>
  )
}
