/**
 * Enhanced load test for the Coterie platform.
 *
 * Simulates realistic user flows against a running dev server:
 *   login → discovery → view profile → wallet → partnerships → logout
 *
 * Scenarios (`SCENARIO` env var):
 *   - `read-heavy`  (default): 90% reads, 10% writes. Models browsing traffic.
 *   - `write-heavy`:            30% reads, 70% writes. Models payment / transfer spikes.
 *   - `mixed`:                  60% reads, 40% writes. Even distribution.
 *
 * Concurrency & duration are configurable:
 *   CONCURRENCY=10 DURATION_SEC=30 bun run tests/load/load-test.ts
 *   CONCURRENCY=100 DURATION_SEC=60 SCENARIO=write-heavy bun run tests/load/load-test.ts
 *
 * Output:
 *   - Human-readable summary to stdout.
 *   - Structured JSON report to `tests/load/reports/load-{timestamp}-{scenario}-{concurrency}u.json`.
 *
 * Metrics captured:
 *   - Latency: p50, p95, p99, mean, min, max (per-endpoint + aggregate).
 *   - Error rate (overall + per-endpoint, broken down by status code).
 *   - Throughput: requests/sec (overall + per-endpoint).
 *   - Total requests, successes, failures, scenario splits.
 *
 * Requires: dev server running on http://localhost:3000 (override via BASE_URL).
 */

import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// ─────────────────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────────────────

const BASE = process.env.BASE_URL || 'http://localhost:3000'
const CONCURRENCY = parseInt(process.env.CONCURRENCY || '10', 10)
const DURATION_SEC = parseInt(process.env.DURATION_SEC || process.env.DURATION || '30', 10)
const SCENARIO = (process.env.SCENARIO || 'read-heavy') as
  | 'read-heavy'
  | 'write-heavy'
  | 'mixed'

// Hard per-request timeout. Prevents a single slow endpoint (e.g. login
// under heavy DB contention) from blocking a worker for the entire test
// duration. Aborted requests are recorded as `:timeout` errors.
const REQUEST_TIMEOUT_MS = parseInt(
  process.env.REQUEST_TIMEOUT_MS || '15000',
  10,
)

// A known seeded profile id used by the "view profile" step. Falls back
// gracefully if it doesn't exist (the route returns 404, which counts as
// a failure but doesn't abort the user flow).
const DEMO_PROFILE_ID =
  process.env.LOAD_TEST_PROFILE_ID || 'cmrs14tet004vrhlsima348nr'

// Demo account credentials (seeded by `tests/helpers/seed.ts`).
const DEMO_EMAIL = process.env.LOAD_TEST_EMAIL || 'you@coterie.app'
const DEMO_PASSWORD = process.env.LOAD_TEST_PASSWORD || 'demo1234'

// ─────────────────────────────────────────────────────────────────────────────
// Scenario weights (probability of a write step within a user flow)
// ─────────────────────────────────────────────────────────────────────────────

const SCENARIO_WEIGHTS: Record<typeof SCENARIO, { write: number; read: number }> = {
  'read-heavy': { write: 0.1, read: 0.9 },
  'write-heavy': { write: 0.7, read: 0.3 },
  mixed: { write: 0.4, read: 0.6 },
}

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

interface EndpointStat {
  endpoint: string
  requests: number
  successes: number
  failures: number
  latencies: number[]
  statusBreakdown: Record<string, number>
}

interface LoadReport {
  generatedAt: string
  scenario: typeof SCENARIO
  config: {
    baseUrl: string
    concurrency: number
    durationSec: number
  }
  summary: {
    totalRequests: number
    successes: number
    failures: number
    errorRatePct: number
    throughputPerSec: number
    durationMs: number
    completedCycles: number
  }
  latency: {
    p50: number
    p95: number
    p99: number
    mean: number
    min: number
    max: number
  }
  perEndpoint: Array<
    Omit<EndpointStat, 'latencies'> & {
      p50: number
      p95: number
      p99: number
      mean: number
      throughputPerSec: number
      errorRatePct: number
    }
  >
  errors: Record<string, number>
}

// ─────────────────────────────────────────────────────────────────────────────
// Stats collection (per-endpoint + aggregate)
// ─────────────────────────────────────────────────────────────────────────────

const endpointStats = new Map<string, EndpointStat>()
const allLatencies: number[] = []
let totalRequests = 0
let totalSuccesses = 0
let totalFailures = 0
let completedCycles = 0
const errorBreakdown = new Map<string, number>()
const startTime = Date.now()

function getStat(endpoint: string): EndpointStat {
  let s = endpointStats.get(endpoint)
  if (!s) {
    s = {
      endpoint,
      requests: 0,
      successes: 0,
      failures: 0,
      latencies: [],
      statusBreakdown: {},
    }
    endpointStats.set(endpoint, s)
  }
  return s
}

async function timed(
  endpoint: string,
  fn: (signal: AbortSignal) => Promise<Response>,
): Promise<Response | null> {
  const stat = getStat(endpoint)
  const start = Date.now()
  totalRequests++
  stat.requests++
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const res = await fn(controller.signal)
    const ms = Date.now() - start
    stat.latencies.push(ms)
    allLatencies.push(ms)
    stat.statusBreakdown[String(res.status)] =
      (stat.statusBreakdown[String(res.status)] || 0) + 1
    // 2xx + 3xx count as success. 3xx is required because NextAuth's
    // credentials callback redirects (302) on successful login even when
    // `redirect=false` is set — the cookie is set on the 302 response.
    if (res.status >= 200 && res.status < 400) {
      totalSuccesses++
      stat.successes++
    } else {
      totalFailures++
      stat.failures++
      const key = `${endpoint}:${res.status}`
      errorBreakdown.set(key, (errorBreakdown.get(key) || 0) + 1)
    }
    return res
  } catch (err) {
    const ms = Date.now() - start
    stat.latencies.push(ms)
    allLatencies.push(ms)
    totalFailures++
    stat.failures++
    const isTimeout =
      err instanceof Error &&
      (err.name === 'AbortError' || /aborted/i.test(err.message))
    const label = isTimeout ? 'timeout' : 'network'
    stat.statusBreakdown[label] = (stat.statusBreakdown[label] || 0) + 1
    const key = `${endpoint}:${label}`
    errorBreakdown.set(key, (errorBreakdown.get(key) || 0) + 1)
    return null
  } finally {
    clearTimeout(timer)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Cookie jar (per-worker) — login sets a session cookie we must replay
// ─────────────────────────────────────────────────────────────────────────────

class CookieJar {
  private cookies = new Map<string, string>()

  capture(res: Response): void {
    // Use the native `getSetCookie()` API when available (Node 20+, undici).
    // It returns the raw Set-Cookie headers as a list — which is the only
    // reliable way to handle multiple cookies that themselves contain commas
    // (e.g. base64 payloads). Falls back to a best-effort split for older
    // runtimes.
    const headers = res.headers as unknown as {
      getSetCookie?: () => string[]
      get: (name: string) => string | null
    }
    let rawCookies: string[]
    if (typeof headers.getSetCookie === 'function') {
      rawCookies = headers.getSetCookie() ?? []
    } else {
      const joined = headers.get('set-cookie')
      rawCookies = joined
        ? joined.split(/,(?=\s*[a-zA-Z0-9_-]+=)/)
        : []
    }
    for (const raw of rawCookies) {
      const pair = raw.split(';')[0]
      if (!pair) continue
      const eq = pair.indexOf('=')
      if (eq <= 0) continue
      const name = pair.slice(0, eq).trim()
      const val = pair.slice(eq + 1).trim()
      if (name) this.cookies.set(name, val)
    }
  }

  header(): string {
    if (this.cookies.size === 0) return ''
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ')
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// User flow simulation
// ─────────────────────────────────────────────────────────────────────────────

// Login mutex — NextAuth's CSRF token is stateful (tied to a per-cookie
// nonce) and the credentials callback performs multiple DB writes that
// SQLite serialises via a single writer lock. Allowing N workers to
// login concurrently turns the CSRF step into a thundering herd: each
// worker clobbers the others' CSRF cookie, the callback spends ~30-60s
// queued on the SQLite writer, and the resulting session cookie is
// often captured against the WRONG CSRF nonce → 401 on the next call.
// Serialising logins keeps the test realistic (real browsers don't
// share a cookie jar) while still allowing the read flow to run
// concurrently once each worker has a valid session.
let loginChain: Promise<unknown> = Promise.resolve()
function withLoginLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = loginChain.then(fn, fn)
  // Don't let a rejection break the chain for the next worker.
  loginChain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

async function fetchWith(
  endpoint: string,
  url: string,
  init: RequestInit,
  jar: CookieJar,
): Promise<Response | null> {
  const headers = new Headers(init.headers)
  const cookie = jar.header()
  if (cookie) headers.set('cookie', cookie)
  const res = await timed(endpoint, (signal) =>
    fetch(url, { ...init, headers, signal }),
  )
  if (res) jar.capture(res)
  return res
}

async function loginUser(jar: CookieJar): Promise<boolean> {
  // 1. Get CSRF token.
  const csrfRes = await fetchWith('csrf', `${BASE}/api/auth/csrf`, {}, jar)
  if (!csrfRes || !csrfRes.ok) return false
  let csrfToken = ''
  try {
    csrfToken = (await csrfRes.json()).csrfToken
  } catch {
    return false
  }
  if (!csrfToken) return false

  // 2. POST credentials callback.
  const loginRes = await fetchWith(
    'login',
    `${BASE}/api/auth/callback/credentials`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `email=${encodeURIComponent(DEMO_EMAIL)}&password=${encodeURIComponent(
        DEMO_PASSWORD,
      )}&csrfToken=${csrfToken}&callbackUrl=%2F&redirect=false`,
      redirect: 'manual',
    },
    jar,
  )
  // NextAuth returns 302 on success (redirect=false still 302s) — accept any
  // 2xx or 3xx as "logged in"; only 4xx/5xx are failures.
  if (!loginRes) return false
  return loginRes.status < 400
}

async function logoutUser(jar: CookieJar): Promise<void> {
  await fetchWith('logout', `${BASE}/api/auth/signout`, { method: 'POST' }, jar)
}

async function readFlow(jar: CookieJar): Promise<void> {
  await fetchWith(
    'discovery',
    `${BASE}/api/discovery?filter=nearby`,
    {},
    jar,
  )
  await fetchWith('profile', `${BASE}/api/profiles/${DEMO_PROFILE_ID}`, {}, jar)
  await fetchWith('wallet', `${BASE}/api/wallet`, {}, jar)
  await fetchWith('partnerships', `${BASE}/api/partnerships`, {}, jar)
  await fetchWith('transactions', `${BASE}/api/transactions`, {}, jar)
}

async function writeFlow(jar: CookieJar): Promise<void> {
  // POST /api/wallet with action=deposit — drives an idempotent wallet
  // deposit through the mock provider (no real money moves). Cheap-ish
  // but exercises the full wallet-service path.
  await fetchWith(
    'wallet-deposit',
    `${BASE}/api/wallet`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'deposit', amount: 10, method: 'mock' }),
    },
    jar,
  )
  // Touch the plans endpoint — cheap public read.
  await fetchWith('plans', `${BASE}/api/plans`, {}, jar)
}

async function simulateUserFlow(jar: CookieJar): Promise<void> {
  // Serialize logins across workers (see `withLoginLock` rationale).
  const loggedIn = await withLoginLock(() => loginUser(jar))
  if (!loggedIn) return
  completedCycles++

  const weights = SCENARIO_WEIGHTS[SCENARIO]
  // Decide at random which "shape" this cycle takes.
  const r = Math.random()
  if (r < weights.read) {
    await readFlow(jar)
  } else if (r < weights.read + weights.write) {
    await writeFlow(jar)
  } else {
    // Shouldn't happen, but fall back to reads.
    await readFlow(jar)
  }

  await logoutUser(jar)
}

// ─────────────────────────────────────────────────────────────────────────────
// Worker
// ─────────────────────────────────────────────────────────────────────────────

async function worker(workerId: number): Promise<void> {
  const jar = new CookieJar()
  const endTime = startTime + DURATION_SEC * 1000
  while (Date.now() < endTime) {
    try {
      await simulateUserFlow(jar)
    } catch {
      // Defensive — never let one worker die.
    }
    // Small jitter so workers don't all hammer in lockstep.
    await new Promise((r) => setTimeout(r, 200 + Math.floor(Math.random() * 300)))
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Stats helpers
// ─────────────────────────────────────────────────────────────────────────────

function percentile(arr: number[], p: number): number {
  if (arr.length === 0) return 0
  const sorted = [...arr].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]!
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0
  return arr.reduce((a, b) => a + b, 0) / arr.length
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

function buildReport(): LoadReport {
  const durationMs = Date.now() - startTime
  const durationSec = durationMs / 1000
  const errorRatePct =
    totalRequests === 0 ? 0 : (totalFailures / totalRequests) * 100
  const throughputPerSec = durationSec > 0 ? totalRequests / durationSec : 0

  const perEndpoint = Array.from(endpointStats.values()).map((s) => ({
    endpoint: s.endpoint,
    requests: s.requests,
    successes: s.successes,
    failures: s.failures,
    statusBreakdown: s.statusBreakdown,
    p50: percentile(s.latencies, 50),
    p95: percentile(s.latencies, 95),
    p99: percentile(s.latencies, 99),
    mean: mean(s.latencies),
    throughputPerSec: durationSec > 0 ? s.requests / durationSec : 0,
    errorRatePct: s.requests === 0 ? 0 : (s.failures / s.requests) * 100,
  }))

  return {
    generatedAt: new Date().toISOString(),
    scenario: SCENARIO,
    config: {
      baseUrl: BASE,
      concurrency: CONCURRENCY,
      durationSec,
    },
    summary: {
      totalRequests,
      successes: totalSuccesses,
      failures: totalFailures,
      errorRatePct: Number(errorRatePct.toFixed(2)),
      throughputPerSec: Number(throughputPerSec.toFixed(2)),
      durationMs,
      completedCycles,
    },
    latency: {
      p50: percentile(allLatencies, 50),
      p95: percentile(allLatencies, 95),
      p99: percentile(allLatencies, 99),
      mean: Number(mean(allLatencies).toFixed(2)),
      min: allLatencies.length > 0 ? Math.min(...allLatencies) : 0,
      max: allLatencies.length > 0 ? Math.max(...allLatencies) : 0,
    },
    perEndpoint: perEndpoint.sort((a, b) => b.requests - a.requests),
    errors: Object.fromEntries(errorBreakdown),
  }
}

function writeReport(report: LoadReport): string {
  const here = dirname(fileURLToPath(import.meta.url))
  const reportsDir = join(here, 'reports')
  mkdirSync(reportsDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = join(
    reportsDir,
    `load-${stamp}-${report.scenario}-${report.config.concurrency}u.json`,
  )
  writeFileSync(file, JSON.stringify(report, null, 2))
  return file
}

async function main(): Promise<void> {
  console.log('┌─────────────────────────────────────────────────────────────┐')
  console.log('│ Coterie load test                                          │')
  console.log('├─────────────────────────────────────────────────────────────┤')
  console.log(`│ Target     : ${BASE}`)
  console.log(`│ Scenario   : ${SCENARIO}`)
  console.log(`│ Concurrency: ${CONCURRENCY} users`)
  console.log(`│ Duration   : ${DURATION_SEC}s`)
  console.log('└─────────────────────────────────────────────────────────────┘')

  const workers = Array.from({ length: CONCURRENCY }, (_, i) => worker(i + 1))
  await Promise.all(workers)

  const report = buildReport()
  const reportFile = writeReport(report)

  console.log('\n┌── Results ─────────────────────────────────────────────────┐')
  console.log(`│ Total requests : ${report.summary.totalRequests}`)
  console.log(`│ Successes      : ${report.summary.successes}`)
  console.log(`│ Failures       : ${report.summary.failures}`)
  console.log(`│ Error rate     : ${report.summary.errorRatePct}%`)
  console.log(`│ Throughput     : ${report.summary.throughputPerSec} req/s`)
  console.log(`│ Cycles         : ${report.summary.completedCycles}`)
  console.log('├── Latency (ms) ────────────────────────────────────────────┤')
  console.log(`│ p50 : ${report.latency.p50}`)
  console.log(`│ p95 : ${report.latency.p95}`)
  console.log(`│ p99 : ${report.latency.p99}`)
  console.log(`│ mean: ${report.latency.mean}`)
  console.log(`│ min : ${report.latency.min}`)
  console.log(`│ max : ${report.latency.max}`)
  console.log('├── Per endpoint ────────────────────────────────────────────┤')
  for (const ep of report.perEndpoint) {
    console.log(
      `│ ${ep.endpoint.padEnd(18)} n=${String(ep.requests).padStart(5)}  ` +
        `p50=${String(ep.p50).padStart(5)}  p95=${String(ep.p95).padStart(5)}  ` +
        `p99=${String(ep.p99).padStart(5)}  err=${ep.errorRatePct.toFixed(1)}%`,
    )
  }
  if (Object.keys(report.errors).length > 0) {
    console.log('├── Errors ──────────────────────────────────────────────────┤')
    for (const [k, v] of Object.entries(report.errors)) {
      console.log(`│ ${k}: ${v}`)
    }
  }
  console.log('└────────────────────────────────────────────────────────────┘')
  console.log(`Report written: ${reportFile}`)
}

main().catch((err) => {
  console.error('Load test failed:', err)
  process.exit(1)
})
