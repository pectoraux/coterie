/**
 * Verify non-admin users cannot access admin APIs.
 *
 * Strategy: replay the NextAuth credentials sign-in flow programmatically,
 * then hit every admin endpoint with both a regular USER cookie jar and an
 * ADMIN cookie jar. Print a pass/fail table.
 */

import { CookieJar } from 'tough-cookie'

const BASE = 'http://localhost:3000'
const PASSWORD = 'demo1234'

/**
 * Each row: [method, path, userExpected, adminExpected, financeExpected]
 *
 * - USER (regular user) should ALWAYS get 403 on admin routes.
 * - ADMIN should always get < 400 (200, 400, 404, etc.).
 * - FINANCE only has admin.finance.manage + admin.audit.view, so routes that
 *   require other permissions (admin.users.manage, admin.config.edit, etc.)
 *   should return 403 for FINANCE.
 */
const ADMIN_ENDPOINTS: Array<[string, string, number, number, number]> = [
  ['GET', '/api/admin/overview',                                  403, 200, 200], // admin.audit.view
  ['GET', '/api/admin/users',                                     403, 200, 403], // admin.users.manage
  ['GET', '/api/admin/audit',                                     403, 200, 200], // admin.audit.view
  ['GET', '/api/admin/wallets',                                   403, 200, 200], // admin.audit.view
  ['GET', '/api/admin/withdrawals',                               403, 200, 200], // wallet.withdraw.approve
  ['GET', '/api/admin/verifications',                             403, 200, 403], // admin.verification.assign
  ['GET', '/api/admin/meetings',                                  403, 200, 200], // admin.audit.view
  ['GET', '/api/admin/partnerships',                              403, 200, 200], // admin.audit.view
  ['GET', '/api/admin/applications',                              403, 200, 200], // admin.audit.view
  ['POST', '/api/admin/lotteries',                                403, 400, 403], // lottery.draw (POST needs body → 400)
  ['GET', '/api/admin/queue',                                     403, 200, 200], // admin.audit.view (may 500 if Redis down)
  ['GET', '/api/admin/feature-flags',                             403, 200, 403], // admin.featureflags.manage
  ['GET', '/api/admin/policies',                                  403, 200, 403], // admin.config.edit
  ['GET', '/api/admin/integrity',                                 403, 200, 200], // admin.audit.view
  ['GET', '/api/admin/merchant',                                  403, 200, 403], // admin.merchant.manage
  ['GET', '/api/admin/identity',                                  403, 200, 403], // admin.identity.manage
  ['GET', '/api/admin/revenue',                                   403, 200, 200], // admin.finance.manage
  ['GET', '/api/admin/fees',                                      403, 200, 200], // admin.finance.manage
  ['GET', '/api/admin/billing?from=2024-01-01&to=2024-12-31',     403, 200, 200], // admin.finance.manage
  ['GET', '/api/admin/payswap-health',                            403, 200, 200], // admin.audit.view
  ['GET', '/api/admin/sso',                                       403, 200, 403], // requireAdmin() — ADMIN/SUPER_ADMIN only
  ['GET', '/api/admin/audit-export?from=2024-01-01&to=2024-12-31&format=csv', 403, 200, 200], // admin.audit.view
  ['GET', '/api/config',                                          200, 200, 200], // public read
  ['PATCH', '/api/config',                                        403, 200, 403], // requireAdmin() — ADMIN/SUPER_ADMIN only
]

async function login(email: string, password: string): Promise<CookieJar> {
  const jar = new CookieJar()
  // 1. Get CSRF token
  const csrfRes = await fetch(`${BASE}/api/auth/csrf`)
  const setCookies = csrfRes.headers.getSetCookie?.() ?? []
  for (const c of setCookies) await jar.setCookie(c, `${BASE}/api/auth/csrf`)
  const { csrfToken } = await csrfRes.json() as { csrfToken: string }
  for (const c of setCookies) await jar.setCookie(c, BASE)

  // 2. POST credentials
  const body = new URLSearchParams({
    email,
    password,
    csrfToken,
    callbackUrl: '/',
    json: 'true',
  })
  const loginRes = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      cookie: await jar.getCookieString(`${BASE}/api/auth/callback/credentials`),
    },
    body: body.toString(),
    redirect: 'manual',
  })
  const loginCookies = loginRes.headers.getSetCookie?.() ?? []
  for (const c of loginCookies) {
    await jar.setCookie(c, `${BASE}/api/auth/callback/credentials`)
    await jar.setCookie(c, BASE)
  }
  return jar
}

async function request(
  jar: CookieJar,
  method: string,
  path: string,
): Promise<{ status: number; ok: boolean }> {
  const url = `${BASE}${path}`
  const cookie = await jar.getCookieString(url)
  const init: RequestInit = {
    method,
    headers: { cookie },
    redirect: 'manual',
  }
  if (method === 'PATCH' || method === 'POST') {
    init.headers = { ...init.headers, 'Content-Type': 'application/json' }
    init.body = JSON.stringify({}) // empty body — auth check runs first
  }
  const r = await fetch(url, init)
  return { status: r.status, ok: r.status < 400 }
}

async function me(jar: CookieJar): Promise<{ role?: string; name?: string } | null> {
  const url = `${BASE}/api/me`
  const cookie = await jar.getCookieString(url)
  const r = await fetch(url, { headers: { cookie } })
  if (!r.ok) return null
  const j = (await r.json()) as { me?: { role?: string; name?: string } }
  return j.me ?? null
}

function color(code: string, s: string) {
  const codes: Record<string, string> = {
    green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m',
    cyan: '\x1b[36m', dim: '\x1b[2m', reset: '\x1b[0m', bold: '\x1b[1m',
  }
  return `${codes[code] || ''}${s}${codes.reset}`
}

async function main() {
  console.log(color('bold', '\n=== Login as regular USER (Liam Bennett) ==='))
  const userJar = await login('sub1@coterie.app', PASSWORD)
  const userMe = await me(userJar)
  console.log(`  /api/me → role=${userMe?.role} name=${userMe?.name}`)
  if (userMe?.role !== 'USER') {
    console.log(color('red', `  ✗ Expected role=USER but got ${userMe?.role}`))
    process.exit(1)
  }

  console.log(color('bold', '\n=== Login as ADMIN (Kwame Admin) ==='))
  const adminJar = await login('admin@coterie.app', PASSWORD)
  const adminMe = await me(adminJar)
  console.log(`  /api/me → role=${adminMe?.role} name=${adminMe?.name}`)
  if (adminMe?.role !== 'ADMIN') {
    console.log(color('red', `  ✗ Expected role=ADMIN but got ${adminMe?.role}`))
    process.exit(1)
  }

  console.log(color('bold', '\n=== Login as FINANCE (Finance Botchway) ==='))
  const finJar = await login('finance@coterie.app', PASSWORD)
  const finMe = await me(finJar)
  console.log(`  /api/me → role=${finMe?.role} name=${finMe?.name}`)

  console.log(color('bold', '\n=== Endpoint checks ===\n'))
  console.log(
    color('dim', '  METHOD  PATH'.padEnd(50)) +
    color('dim', 'USER'.padStart(8)) +
    color('dim', 'ADMIN'.padStart(8)) +
    color('dim', 'FINANCE'.padStart(9)),
  )

  let failures = 0
  for (const [method, path, userExpected, adminExpected, finExpected] of ADMIN_ENDPOINTS) {
    const u = await request(userJar, method, path)
    const a = await request(adminJar, method, path)
    const f = await request(finJar, method, path)

    const userOk = u.status === userExpected
    const adminOk = a.status === adminExpected
    const finOk = f.status === finExpected

    const row =
      `  ${method.padEnd(7)} ${path}`.padEnd(50) +
      (userOk ? color('green', String(u.status).padStart(8)) : color('red', `${u.status}≠${userExpected}`.padStart(8))) +
      (adminOk ? color('green', String(a.status).padStart(8)) : color('red', `${a.status}≠${adminExpected}`.padStart(8))) +
      (finOk ? color('green', String(f.status).padStart(9)) : color('red', `${f.status}≠${finExpected}`.padStart(9)))
    console.log(row)

    if (!userOk || !adminOk || !finOk) failures++
  }

  console.log(color('bold', '\n=== Summary ==='))
  if (failures === 0) {
    console.log(color('green', '  ✓ All endpoints behave as expected — non-admins get 403 on admin routes.'))
  } else {
    console.log(color('red', `  ✗ ${failures} endpoint(s) failed the expected-behavior check.`))
    process.exit(1)
  }
}

main().catch((e) => {
  console.error(color('red', `Fatal: ${e?.stack || e}`))
  process.exit(1)
})
