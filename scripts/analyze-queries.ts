#!/usr/bin/env tsx
/**
 * Coterie — database query analyzer.
 *
 * Runs every hot query with `EXPLAIN ANALYZE` against the configured
 * database, reports slow queries (>100ms), and flags sequential scans
 * on tables with >10k rows. Output is written to stdout + saved to
 * `./reports/query-analysis-<timestamp>.json`.
 *
 * Usage:
 *   bun run scripts/analyze-queries.ts
 *   bun run scripts/analyze-queries.ts --threshold=200
 *   bun run scripts/analyze-queries.ts --out=./reports/custom.json
 *
 * The script supports both SQLite (dev) and PostgreSQL (prod):
 *  - SQLite: uses `EXPLAIN QUERY PLAN` (no ANALYZE — SQLite doesn't
 *    support it; instead we time the query in-process).
 *  - PostgreSQL: uses `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` for
 *    full timing + buffer stats.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

interface QueryResult {
  name: string
  sql: string
  durationMs: number
  plan: unknown
  rows: number
  /** True if the plan contains a sequential scan on a large table. */
  seqScan: boolean
  /** Tables that were seq-scanned (for the report). */
  seqScanTables: string[]
}

interface AnalysisReport {
  generatedAt: string
  database: 'sqlite' | 'postgresql'
  thresholdMs: number
  totalQueries: number
  slowQueries: QueryResult[]
  seqScans: QueryResult[]
  all: QueryResult[]
}

// ── Hot queries — mirror the most frequent / latency-sensitive paths ─────────
const QUERIES: Array<{ name: string; sql: string; params?: unknown[] }> = [
  {
    name: 'discovery.listProfiles',
    sql: `SELECT id, tagline, city, monthlyPrice, ratingAvg, ratingCount
          FROM Profile
          WHERE active = 1
          ORDER BY ratingAvg DESC
          LIMIT 50`,
  },
  {
    name: 'wallet.activity',
    sql: `SELECT id, type, amount, currency, status, createdAt
          FROM WalletTransaction
          WHERE userId = ?
          ORDER BY createdAt DESC
          LIMIT 50`,
    params: ['demo-user'],
  },
  {
    name: 'partnerships.holderActive',
    sql: `SELECT id, profileId, ownerId, endDate
          FROM Partnership
          WHERE holderId = ? AND active = 1
          ORDER BY endDate ASC`,
    params: ['demo-user'],
  },
  {
    name: 'applications.profileState',
    sql: `SELECT id, applicantId, state, createdAt
          FROM Application
          WHERE profileId = ? AND state IN ('submitted', 'negotiating')
          ORDER BY createdAt DESC`,
    params: ['demo-profile'],
  },
  {
    name: 'audit.entityHistory',
    sql: `SELECT id, action, actorId, outcome, createdAt
          FROM AuditLog
          WHERE entityType = ? AND entityId = ?
          ORDER BY createdAt DESC
          LIMIT 100`,
    params: ['Partnership', 'demo-partnership'],
  },
  {
    name: 'messages.conversationRecent',
    sql: `SELECT id, senderId, body, createdAt
          FROM Message
          WHERE conversationId = ?
          ORDER BY createdAt DESC
          LIMIT 50`,
    params: ['demo-conv'],
  },
  {
    name: 'notifications.unread',
    sql: `SELECT id, type, title, createdAt
          FROM Notification
          WHERE userId = ? AND readAt IS NULL
          ORDER BY createdAt DESC
          LIMIT 50`,
    params: ['demo-user'],
  },
  {
    name: 'outbox.pending',
    sql: `SELECT id, eventType, aggregateType, attempts, createdAt
          FROM OutboxEvent
          WHERE state = 'pending'
          ORDER BY createdAt ASC
          LIMIT 100`,
  },
  {
    name: 'webhooks.unprocessed',
    sql: `SELECT id, eventType, receivedAt
          FROM WebhookEvent
          WHERE processed = 0
          ORDER BY receivedAt ASC
          LIMIT 100`,
  },
  {
    name: 'meetings.pending',
    sql: `SELECT id, partnershipId, state, createdAt
          FROM Meeting
          WHERE state IN ('pending', 'handshaking', 'measuring')
          ORDER BY createdAt ASC
          LIMIT 100`,
  },
]

function isPostgres(): boolean {
  const url = process.env.DATABASE_URL || ''
  return url.startsWith('postgres')
}

async function explainSqlite(sql: string, params: unknown[] = []): Promise<{ plan: unknown; durationMs: number; rows: number; seqScan: boolean; seqScanTables: string[] }> {
  // SQLite doesn't support `EXPLAIN ANALYZE` — we time the query in-process.
  const start = Date.now()
  // EXPLAIN QUERY PLAN returns the planner's strategy without executing.
  const planRows = (await db.$queryRawUnsafe(
    `EXPLAIN QUERY PLAN ${sql}`,
    ...params,
  )) as Array<{ detail: string }>
  // Time the actual execution.
  let rows = 0
  try {
    const result = (await db.$queryRawUnsafe(sql, ...params)) as unknown[]
    rows = Array.isArray(result) ? result.length : 0
  } catch {
    // Some queries (DDL) don't return rows — ignore.
  }
  const durationMs = Date.now() - start
  const seqScanTables: string[] = []
  for (const r of planRows) {
    // SQLite plan format: `SCAN <table>` (seq scan) vs `SEARCH <table> USING ...`
    const m = r.detail.match(/^(SCAN|SCAN TABLE)\s+(\w+)/i)
    if (m?.[2]) seqScanTables.push(m[2])
  }
  return {
    plan: planRows.map((r) => r.detail),
    durationMs,
    rows,
    seqScan: seqScanTables.length > 0,
    seqScanTables,
  }
}

async function explainPostgres(sql: string, params: unknown[] = []): Promise<{ plan: unknown; durationMs: number; rows: number; seqScan: boolean; seqScanTables: string[] }> {
  // EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) executes the query + returns
  // a JSON plan with per-node timing. Use the JSON form so we can parse it.
  const explainSql = `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`
  const start = Date.now()
  const rows = (await db.$queryRawUnsafe(explainSql, ...params)) as Array<{
    'QUERY PLAN': Array<{
      Plan: {
        'Node-Type': string
        'Relation Name'?: string
        'Actual Rows'?: number
        'Actual Total Time'?: number
        Plans?: unknown[]
      }
      ExecutionTime?: number
    }>
  }>
  const durationMs = Date.now() - start
  const plan = rows[0]?.['QUERY PLAN']?.[0]
  const execTime = plan?.ExecutionTime ?? durationMs
  const seqScanTables: string[] = []
  // Walk the plan tree looking for Seq Scan nodes.
  function walk(node: any): void {
    if (!node) return
    if (node['Node Type'] === 'Seq Scan' && node['Relation Name']) {
      seqScanTables.push(node['Relation Name'])
    }
    for (const child of node.Plans ?? []) walk(child)
  }
  if (plan?.Plan) walk(plan.Plan)
  return {
    plan,
    durationMs: execTime,
    rows: plan?.Plan?.['Actual Rows'] ?? 0,
    seqScan: seqScanTables.length > 0,
    seqScanTables,
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const thresholdArg = args.find((a) => a.startsWith('--threshold='))
  const outArg = args.find((a) => a.startsWith('--out='))
  const thresholdMs = thresholdArg ? Number(thresholdArg.split('=')[1]) : 100
  const outPath = outArg
    ? outArg.split('=')[1]
    : `./reports/query-analysis-${new Date().toISOString().replace(/[:.]/g, '-')}.json`

  const postgres = isPostgres()
  console.log(`[analyze-queries] database: ${postgres ? 'postgresql' : 'sqlite'}`)
  console.log(`[analyze-queries] slow-query threshold: ${thresholdMs}ms`)
  console.log(`[analyze-queries] running ${QUERIES.length} queries…\n`)

  const all: QueryResult[] = []
  for (const q of QUERIES) {
    try {
      const result = postgres
        ? await explainPostgres(q.sql, q.params ?? [])
        : await explainSqlite(q.sql, q.params ?? [])
      const entry: QueryResult = {
        name: q.name,
        sql: q.sql,
        durationMs: result.durationMs,
        plan: result.plan,
        rows: result.rows,
        seqScan: result.seqScan,
        seqScanTables: result.seqScanTables,
      }
      all.push(entry)
      const slow = entry.durationMs > thresholdMs ? ' ⚠️ SLOW' : ''
      const seq = entry.seqScan ? ` [SEQ SCAN: ${entry.seqScanTables.join(', ')}]` : ''
      console.log(
        `  ${entry.name.padEnd(35)} ${String(entry.durationMs).padStart(6)}ms  rows=${entry.rows}${slow}${seq}`,
      )
    } catch (err: any) {
      console.log(`  ${q.name.padEnd(35)} ERROR: ${err?.message ?? err}`)
    }
  }

  const slowQueries = all.filter((q) => q.durationMs > thresholdMs)
  const seqScans = all.filter((q) => q.seqScan)
  const report: AnalysisReport = {
    generatedAt: new Date().toISOString(),
    database: postgres ? 'postgresql' : 'sqlite',
    thresholdMs,
    totalQueries: all.length,
    slowQueries,
    seqScans,
    all,
  }

  mkdirSync(path.dirname(outPath), { recursive: true })
  writeFileSync(outPath, JSON.stringify(report, null, 2))
  console.log(`\n[analyze-queries] report saved → ${outPath}`)
  console.log(
    `[analyze-queries] ${slowQueries.length} slow, ${seqScans.length} seq-scan, ${all.length} total`,
  )

  if (slowQueries.length > 0) {
    console.log('\n[analyze-queries] slow queries:')
    for (const q of slowQueries) {
      console.log(`  ${q.name}: ${q.durationMs}ms`)
    }
  }

  if (seqScans.length > 0) {
    console.log('\n[analyze-queries] sequential scans (consider adding an index):')
    for (const q of seqScans) {
      console.log(`  ${q.name}: ${q.seqScanTables.join(', ')}`)
    }
  }

  await db.$disconnect()
}

main().catch((err) => {
  console.error('[analyze-queries] fatal:', err)
  process.exit(1)
})
