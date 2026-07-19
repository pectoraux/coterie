/**
 * Simple load test for Coterie.
 * Simulates concurrent users: login → browse → view profile → wallet → logout.
 *
 * Usage:
 *   bun run tests/load/load-test.ts              # 10 users, 30s
 *   CONCURRENCY=100 DURATION=60 bun run tests/load/load-test.ts  # 100 users, 60s
 *
 * Requires: dev server running on http://localhost:3000
 */
const BASE = process.env.BASE_URL || 'http://localhost:3000'
const CONCURRENCY = parseInt(process.env.CONCURRENCY || '10')
const DURATION_SEC = parseInt(process.env.DURATION || '30')

interface Stats {
  requests: number
  successes: number
  failures: number
  latencies: number[]
  errors: Map<string, number>
}

const stats: Stats = {
  requests: 0,
  successes: 0,
  failures: 0,
  latencies: [],
  errors: new Map(),
}

async function timed(label: string, fn: () => Promise<Response>): Promise<Response | null> {
  const start = Date.now()
  stats.requests++
  try {
    const res = await fn()
    const ms = Date.now() - start
    stats.latencies.push(ms)
    if (res.ok) {
      stats.successes++
    } else {
      stats.failures++
      const key = `${label}:${res.status}`
      stats.errors.set(key, (stats.errors.get(key) || 0) + 1)
    }
    return res
  } catch (e) {
    stats.failures++
    const key = `${label}:network`
    stats.errors.set(key, (stats.errors.get(key) || 0) + 1)
    return null
  }
}

async function simulateUser(): Promise<void> {
  // Login as demo user
  const csrfRes = await timed('csrf', () => fetch(`${BASE}/api/auth/csrf`))
  if (!csrfRes) return
  const { csrfToken } = await csrfRes.json()

  const loginRes = await timed('login', () =>
    fetch(`${BASE}/api/auth/callback/credentials`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `email=you@coterie.app&password=demo1234&csrfToken=${csrfToken}&callbackUrl=%2F&redirect=false`,
      redirect: 'manual',
    }),
  )

  // Get session cookie (simplified — in real load test, manage cookies)
  // Browse discovery
  await timed('discovery', () => fetch(`${BASE}/api/discovery?filter=nearby`))
  // View a profile
  await timed('profile', () => fetch(`${BASE}/api/profiles/cmrrmsz2r000krh6yizi2px3h`))
  // Check wallet
  await timed('wallet', () => fetch(`${BASE}/api/wallet`))
  // Check partnerships
  await timed('partnerships', () => fetch(`${BASE}/api/partnerships`))
  // Check transactions
  await timed('transactions', () => fetch(`${BASE}/api/transactions`))
}

async function worker(): Promise<void> {
  const endTime = Date.now() + DURATION_SEC * 1000
  while (Date.now() < endTime) {
    await simulateUser()
    await new Promise((r) => setTimeout(r, 500)) // 500ms between cycles
  }
}

function percentile(arr: number[], p: number): number {
  if (arr.length === 0) return 0
  const sorted = [...arr].sort((a, b) => a - b)
  const idx = Math.ceil((p / 100) * sorted.length) - 1
  return sorted[Math.max(0, idx)]
}

async function main() {
  console.log(`Load test: ${CONCURRENCY} concurrent users for ${DURATION_SEC}s`)
  console.log(`Target: ${BASE}`)
  console.log('---')

  const workers = Array.from({ length: CONCURRENCY }, () => worker())
  await Promise.all(workers)

  console.log('---')
  console.log('Results:')
  console.log(`  Total requests: ${stats.requests}`)
  console.log(`  Successes: ${stats.successes}`)
  console.log(`  Failures: ${stats.failures}`)
  console.log(`  Success rate: ${((stats.successes / stats.requests) * 100).toFixed(1)}%`)
  console.log(`  Latency p50: ${percentile(stats.latencies, 50)}ms`)
  console.log(`  Latency p95: ${percentile(stats.latencies, 95)}ms`)
  console.log(`  Latency p99: ${percentile(stats.latencies, 99)}ms`)
  console.log(`  Throughput: ${(stats.requests / DURATION_SEC).toFixed(1)} req/s`)

  if (stats.errors.size > 0) {
    console.log('  Errors:')
    for (const [key, count] of stats.errors) {
      console.log(`    ${key}: ${count}`)
    }
  }
}

main().catch(console.error)
