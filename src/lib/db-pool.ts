/**
 * Database connection-pooling helper.
 *
 * Prisma Client ships with a built-in connection pool — every
 * `PrismaClient` instance holds a pool of `connection_limit` database
 * connections (default: `num_cpus * 2 + 1`). The pool size and timeout
 * are configured via the `DATABASE_URL` query string:
 *
 *   postgresql://user:pass@host:5432/db?schema=public
 *     &connection_limit=10        # max simultaneous connections
 *     &pool_timeout=10            # seconds to wait for a free connection
 *     &connect_timeout=30         # seconds to establish a new connection
 *     &socket_timeout=20          # seconds before an idle query is killed
 *     &pgbouncer=true             # required when fronting Postgres with PgBouncer
 *     &directUrl=postgresql://... # bypass PgBouncer for migrations
 *
 * For serverless platforms (Vercel Functions, Cloud Run, AWS Lambda):
 *
 *   - Front Postgres with **PgBouncer** in transaction-pooling mode
 *     (`pool_mode = transaction`). This multiplexes hundreds of short-
 *     lived function connections onto a small pool of long-lived server
 *     connections.
 *   - Set `connection_limit=1` in the app's `DATABASE_URL` when using
 *     PgBouncer — each function instance holds ONE PgBouncer connection,
 *     and PgBouncer multiplexes it across transactions. Higher limits
 *     exhaust PgBouncer's own pool and cause `FATAL: too many connections`.
 *   - Set `?pgbouncer=true` so Prisma doesn't issue `PREPARE` statements
 *     (PgBouncer in transaction mode does not preserve prepared-statement
 *     state across transactions).
 *   - Provide `directUrl` (a non-PgBouncer URL) for `prisma migrate deploy`
 *     — migrations use advisory locks + `ALTER TYPE` which require a
 *     direct server connection.
 *
 * Example `prisma.config.ts` / env:
 *
 *   DATABASE_URL="postgresql://app:pass@pgbouncer.internal:6432/coterie?schema=public&connection_limit=1&pgbouncer=true"
 *   DIRECT_DATABASE_URL="postgresql://app:pass@postgres.internal:5432/coterie?schema=public"
 *
 * This module exposes:
 *
 *   - `getPoolConfig()` — parses the active `DATABASE_URL` into a
 *     structured object (provider, host, pool size, timeout, pgbouncer).
 *   - `getPoolStats()` — best-effort runtime stats from the Prisma Client
 *     (Prisma does not officially expose pool metrics, so we report
 *     what's available + an `active_queries` proxy via `$queryRaw` on
 *     Postgres). On SQLite this returns static info.
 *
 * Server-only.
 */

import { db } from '@/lib/db'

export interface PoolConfig {
  /** Active Prisma datasource provider — `'sqlite' | 'postgresql'`. */
  provider: 'sqlite' | 'postgresql' | string
  /** Parsed from `?connection_limit=N`. Defaults to `num_cpus * 2 + 1` when absent. */
  connectionLimit: number | null
  /** Parsed from `?pool_timeout=N` (seconds). */
  poolTimeoutSec: number | null
  /** Parsed from `?connect_timeout=N` (seconds). */
  connectTimeoutSec: number | null
  /** True when `?pgbouncer=true` is set. */
  pgbouncer: boolean
  /** The non-PgBouncer URL when `directUrl` is set, else null. */
  directUrl: string | null
  /** Raw DATABASE_URL (password masked) — for logging. */
  maskedUrl: string
}

function maskUrl(raw: string): string {
  try {
    const u = new URL(raw)
    if (u.password) u.password = '***'
    if (u.username) u.username = u.username
    return u.toString()
  } catch {
    // SQLite URLs (file:./...) or invalid — return as-is if it doesn't
    // look like a connection string with credentials.
    if (raw.startsWith('file:')) return raw
    return '<invalid-url>'
  }
}

function parseQuery(raw: string): URLSearchParams {
  try {
    return new URL(raw).searchParams
  } catch {
    return new URLSearchParams()
  }
}

/**
 * Parse the active `DATABASE_URL` into a structured pool config.
 *
 * Returns `provider: 'sqlite'` with nulls when running on the dev
 * SQLite database (no pool to configure).
 */
export function getPoolConfig(): PoolConfig {
  const raw = process.env.DATABASE_URL || ''
  const provider = raw.startsWith('file:')
    ? 'sqlite'
    : raw.startsWith('postgres')
      ? 'postgresql'
      : 'unknown'
  const q = parseQuery(raw)
  const limit = q.get('connection_limit')
  const poolTimeout = q.get('pool_timeout')
  const connectTimeout = q.get('connect_timeout')
  return {
    provider,
    connectionLimit: limit ? Number(limit) : null,
    poolTimeoutSec: poolTimeout ? Number(poolTimeout) : null,
    connectTimeoutSec: connectTimeout ? Number(connectTimeout) : null,
    pgbouncer: q.get('pgbouncer') === 'true',
    directUrl: process.env.DIRECT_DATABASE_URL ?? null,
    maskedUrl: maskUrl(raw),
  }
}

export interface PoolStats {
  /** Static config snapshot (parsed from DATABASE_URL). */
  config: PoolConfig
  /** ISO timestamp of the measurement. */
  measuredAt: string
  /** Number of currently-active queries (Postgres only — `pg_stat_activity`). */
  activeQueries: number | null
  /** Number of idle connections (Postgres only). */
  idleConnections: number | null
  /** Total connections to the DB (Postgres only). */
  totalConnections: number | null
  /** Max connections configured on the Postgres server (`SHOW max_connections`). */
  maxConnections: number | null
  /** Prisma Client version. */
  prismaVersion: string | null
}

/**
 * Best-effort runtime pool stats.
 *
 * Prisma Client does not officially expose pool metrics (no internal
 * counters for "active vs idle in pool"). This function therefore
 * falls back to the database itself:
 *
 *  - On **PostgreSQL**: queries `pg_stat_activity` for active/idle
 *    connections and `SHOW max_connections` for the server limit.
 *  - On **SQLite**: returns nulls (single-process, no pool).
 *
 * Use this in the dev dashboard + admin metrics endpoint. It opens
 * ONE additional short-lived query per call — do NOT poll it from
 * the hot path.
 */
export async function getPoolStats(): Promise<PoolStats> {
  const config = getPoolConfig()
  const prismaVersion =
    // @ts-expect-error — Prisma exposes `_engine`/version info at runtime.
    db._engine?.version ?? db._engineConfig?.env?.clientVersion ?? null

  if (config.provider !== 'postgresql') {
    return {
      config,
      measuredAt: new Date().toISOString(),
      activeQueries: null,
      idleConnections: null,
      totalConnections: null,
      maxConnections: null,
      prismaVersion,
    }
  }

  try {
    // pg_stat_activity exposes one row per connection. Filter to the
    // current database + user to avoid noise from other tenants on
    // shared Postgres.
    const rows = (await db.$queryRaw`
      SELECT
        COUNT(*) FILTER (WHERE state = 'active') AS active,
        COUNT(*) FILTER (WHERE state = 'idle') AS idle,
        COUNT(*) AS total
      FROM pg_stat_activity
      WHERE datname = current_database()
    `) as Array<{ active: bigint; idle: bigint; total: bigint }>

    const maxRows = (await db.$queryRaw`
      SHOW max_connections
    `) as Array<{ max_connections: bigint | string }>

    const r = rows[0]
    const m = maxRows[0]
    return {
      config,
      measuredAt: new Date().toISOString(),
      activeQueries: r ? Number(r.active) : null,
      idleConnections: r ? Number(r.idle) : null,
      totalConnections: r ? Number(r.total) : null,
      maxConnections: m ? Number(m.max_connections) : null,
      prismaVersion,
    }
  } catch {
    // Permissions errors (e.g. non-superuser can't see other connections)
    // return nulls rather than crashing the dashboard.
    return {
      config,
      measuredAt: new Date().toISOString(),
      activeQueries: null,
      idleConnections: null,
      totalConnections: null,
      maxConnections: null,
      prismaVersion,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PgBouncer — reference configuration
// ─────────────────────────────────────────────────────────────────────────────
//
// The recommended PgBouncer config for the Coterie app:
//
//   [databases]
//   coterie = host=postgres.internal port=5432 dbname=coterie
//
//   [pgbouncer]
//   listen_addr = 0.0.0.0
//   listen_port = 6432
//   auth_type = scram-sha-256
//   auth_file = /etc/pgbouncer/userlist.txt
//   pool_mode = transaction
//   max_client_conn = 1000          ; per-instance client cap
//   default_pool_size = 25          ; server connections per (db,user)
//   reserve_pool_size = 5           ; burst capacity
//   reserve_pool_timeout = 3        ; seconds before dipping into reserve
//   server_idle_timeout = 600       ; close idle server conns after 10m
//   query_wait_timeout = 30         ; kill clients waiting >30s for a slot
//   server_reset_query = DISCARD ALL
//   ignore_startup_parameters = extra_float_digits,search_path
//
// Then in the app:
//
//   DATABASE_URL="postgresql://app:pass@pgbouncer.internal:6432/coterie?schema=public&connection_limit=1&pgbouncer=true&pool_timeout=30"
//   DIRECT_DATABASE_URL="postgresql://app:pass@postgres.internal:5432/coterie?schema=public"
//
// The `DIRECT_DATABASE_URL` is used by `prisma migrate deploy` and any
// code that needs `LISTEN/NOTIFY`, prepared statements, or session-level
// features (none of which work through PgBouncer in transaction mode).
