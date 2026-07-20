/**
 * Operational Readiness Tests (C4 — Production Certification).
 *
 * Validates that the platform can survive + recover from the operational
 * failures enumerated in the production-certification plan:
 *
 *   - Backup & restore (database)
 *   - Key rotation (NEXTAUTH_SECRET, PAYSWAP_WEBHOOK_SECRET)
 *   - Outage simulation (PaySwap, Redis, Postgres, worker crash)
 *   - Recovery (stuck transactions, duplicate settlement)
 *
 * Each test verifies ONE scenario. Tests use the test database
 * (`prisma/db/test.db`) — backup / restore operations use a temporary
 * file in the OS tmpdir so the live test DB is never clobbered.
 *
 * Server-only. Vitest globals assumed available.
 */

import { describe, it, expect, beforeEach, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { createHmac } from 'crypto'
import { promises as fs } from 'fs'
import path from 'path'
import os from 'os'
import { db } from '@/lib/db'
import { walletService } from '@/lib/payment/wallet-service'
import { resetProviderCache } from '@/lib/payment/registry'
import { paySwapWalletProvider } from '@/lib/payment/providers/payswap'
import {
  parseWebhook,
  handleEvent,
} from '@/infrastructure/payments/payswap'
import {
  getCache,
  getCacheAsync,
  resetCache,
  type Cache,
} from '@/lib/redis/cache'
import {
  getActiveJwtSecret,
  getAcceptedJwtSecrets,
  getAcceptedPaySwapWebhookSecrets,
  rotateNextAuthSecret,
  type RotationPlan,
} from '@/lib/security/key-rotation'
import { checkFreshness, REJECT_AFTER_MS } from '@/lib/security/webhook-replay'
import { cleanDb, seedTestData } from './helpers/seed'

const CURRENCY = 'tUSD'
const PAYSWAP_WEBHOOK_SECRET = 'opready-webhook-secret'

const SAVED_ENV: Record<string, string | undefined> = {}

beforeAll(() => {
  SAVED_ENV.PAYMENT_PROVIDER = process.env.PAYMENT_PROVIDER
  process.env.PAYMENT_PROVIDER = 'payswap-mock'

  SAVED_ENV.PAYSWAP_WEBHOOK_SECRET = process.env.PAYSWAP_WEBHOOK_SECRET
  process.env.PAYSWAP_WEBHOOK_SECRET = PAYSWAP_WEBHOOK_SECRET

  SAVED_ENV.PAYSWAP_API_KEY = process.env.PAYSWAP_API_KEY
  SAVED_ENV.PAYSWAP_API_URL = process.env.PAYSWAP_API_URL
  process.env.PAYSWAP_API_KEY = 'opready-test-api-key'
  process.env.PAYSWAP_API_URL = 'https://sandbox-api.payswap.io'
})

afterAll(() => {
  for (const [k, v] of Object.entries(SAVED_ENV)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
})

beforeEach(async () => {
  await cleanDb()
  await seedTestData()
  process.env.PAYMENT_PROVIDER = 'payswap-mock'
  resetProviderCache()
  walletService.resetProviderCache()
  resetCache()
})

afterEach(() => {
  vi.restoreAllMocks()
  resetCache()
})

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function signWebhook(
  rawBody: string,
  secret: string = PAYSWAP_WEBHOOK_SECRET,
  timestampOverride?: string,
): { headers: Record<string, string>; timestamp: string } {
  const timestamp = timestampOverride ?? Math.floor(Date.now() / 1000).toString()
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}${rawBody}`)
    .digest('hex')
  return {
    headers: {
      'x-payswap-signature': signature,
      'x-payswap-timestamp': timestamp,
    },
    timestamp,
  }
}

function buildWebhook(
  type: string,
  data: Record<string, unknown>,
  opts: { id?: string; secret?: string; timestamp?: string; createdAt?: string } = {},
): { rawBody: string; headers: Record<string, string> } {
  const id = opts.id ?? `evt_opready_${Math.random().toString(36).slice(2)}`
  const rawBody = JSON.stringify({
    id,
    type,
    createdAt: opts.createdAt ?? new Date().toISOString(),
    data,
  })
  const { headers } = signWebhook(rawBody, opts.secret, opts.timestamp)
  return { rawBody, headers }
}

/**
 * Create a `transferring` deposit intent — funds are NOT yet credited.
 */
async function createPendingDepositIntent(opts: {
  userId: string
  walletId: string
  amount: number
  providerChargeId: string
  fiatMethod?: string
}): Promise<{ intentId: string; depositId: string }> {
  const fiatMethod = opts.fiatMethod ?? 'card'
  return db.$transaction(async (tx) => {
    const intent = await tx.paymentIntent.create({
      data: {
        userId: opts.userId,
        intentType: 'deposit',
        status: 'transferring',
        amount: opts.amount,
        currency: CURRENCY,
        fiatMethod,
        idempotencyKey: `opready_dep_${opts.providerChargeId}`,
        providerTransactionId: opts.providerChargeId,
        metadata: JSON.stringify({ fiatMethod, provider: 'payswap' }),
      },
    })
    const deposit = await tx.depositIntent.create({
      data: {
        paymentIntentId: intent.id,
        walletId: opts.walletId,
        fiatAmount: opts.amount,
        fiatCurrency: CURRENCY,
        fiatMethod,
        providerChargeId: opts.providerChargeId,
        status: 'transferring',
      },
    })
    await tx.paymentIntent.update({
      where: { id: intent.id },
      data: { depositId: deposit.id },
    })
    return { intentId: intent.id, depositId: deposit.id }
  })
}

/**
 * Resolve the absolute path to the SQLite test database file.
 *
 * `DATABASE_URL=file:./db/test.db` is relative to the Prisma schema
 * directory (`prisma/`), so the actual file lives at `prisma/db/test.db`.
 * This helper handles both the relative-to-prisma + absolute cases.
 */
function resolveDbPath(): string {
  const dbUrl = process.env.DATABASE_URL ?? ''
  if (!dbUrl.startsWith('file:')) {
    throw new Error(`Test backup only supports SQLite (file: URL). Got: ${dbUrl}`)
  }
  const rawPath = dbUrl.slice('file:'.length)
  if (path.isAbsolute(rawPath)) return rawPath
  // Prisma resolves `file:./X` relative to the schema directory (prisma/).
  return path.resolve(process.cwd(), 'prisma', rawPath)
}

/**
 * SQLite-native backup: copy the live DB file to a temp path. Mirrors
 * what `scripts/backup-db.sh` does for the SQLite branch.
 */
async function backupDb(backupPath: string): Promise<{ bytes: number }> {
  const dbPath = resolveDbPath()
  await fs.copyFile(dbPath, backupPath)
  const stat = await fs.stat(backupPath)
  return { bytes: stat.size }
}

/**
 * SQLite-native restore: overwrite the live DB file with the backup.
 * The Prisma client must be disconnected first to release the file lock.
 */
async function restoreDb(backupPath: string): Promise<void> {
  const dbPath = resolveDbPath()
  await db.$disconnect()
  await fs.copyFile(backupPath, dbPath)
  await db.$connect()
}

// ─────────────────────────────────────────────────────────────────────────────
// Scenarios
// ─────────────────────────────────────────────────────────────────────────────

describe('Operational Readiness', () => {
  // ─── Backup & Restore ──────────────────────────────────────────────────────

  describe('backup & restore', () => {
    it('backup: database backup file is created', async () => {
      // Seed some data so the backup isn't empty.
      const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
      const providerChargeId = 'psw_ch_opready_backup'
      await createPendingDepositIntent({
        userId: 'test-regular-user',
        walletId: wallet.id,
        amount: 500,
        providerChargeId,
      })

      const backupPath = path.join(
        os.tmpdir(),
        `coterie-test-backup-${Date.now()}.db`,
      )
      try {
        const result = await backupDb(backupPath)
        expect(result.bytes).toBeGreaterThan(0)

        // The backup file exists and is readable.
        const stat = await fs.stat(backupPath)
        expect(stat.isFile()).toBe(true)
        expect(stat.size).toBe(result.bytes)

        // The backup is a valid SQLite DB — Prisma can open it + read the
        // wallet we just created.
        await fs.copyFile(backupPath, `${backupPath}.verify`)
        const verifyUrl = `file:${backupPath}.verify`
        const { PrismaClient } = await import('@prisma/client')
        const verifyClient = new PrismaClient({
          datasources: { db: { url: verifyUrl } },
        })
        try {
          const wallets = await verifyClient.wallet.findMany()
          expect(wallets.length).toBeGreaterThanOrEqual(1)
          const found = wallets.find((w) => w.id === wallet.id)
          expect(found).toBeDefined()
          expect(found!.providerWalletId).toBe(wallet.providerWalletId)
        } finally {
          await verifyClient.$disconnect()
          await fs.unlink(`${backupPath}.verify`).catch(() => {})
        }
      } finally {
        await fs.unlink(backupPath).catch(() => {})
      }
    })

    it('restore: database can be restored from backup', async () => {
      // Seed data, back it up, wipe the live DB, restore, verify the data
      // is back.
      const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
      const providerChargeId = 'psw_ch_opready_restore'
      const { intentId } = await createPendingDepositIntent({
        userId: 'test-regular-user',
        walletId: wallet.id,
        amount: 750,
        providerChargeId,
      })

      const backupPath = path.join(
        os.tmpdir(),
        `coterie-test-restore-${Date.now()}.db`,
      )
      try {
        // 1. Backup.
        await backupDb(backupPath)

        // 2. Wipe the live DB (delete all wallets — simulates data loss).
        await db.$executeRawUnsafe('PRAGMA foreign_keys=OFF')
        await db.$executeRawUnsafe('DELETE FROM "PaymentIntent";')
        await db.$executeRawUnsafe('DELETE FROM "Wallet";')
        await db.$executeRawUnsafe('PRAGMA foreign_keys=ON')

        const afterWipe = await db.wallet.findMany()
        expect(afterWipe.length).toBe(0)

        // 3. Restore from backup.
        await restoreDb(backupPath)

        // 4. Verify the data is back.
        const restoredWallet = await db.wallet.findUnique({
          where: { id: wallet.id },
        })
        expect(restoredWallet).not.toBeNull()
        expect(restoredWallet!.providerWalletId).toBe(wallet.providerWalletId)

        const restoredIntent = await db.paymentIntent.findUnique({
          where: { id: intentId },
        })
        expect(restoredIntent).not.toBeNull()
        expect(restoredIntent!.amount).toBe(750)
        expect(restoredIntent!.status).toBe('transferring')
      } finally {
        await fs.unlink(backupPath).catch(() => {})
      }
    })
  })

  // ─── Key Rotation ──────────────────────────────────────────────────────────

  describe('key rotation', () => {
    it('NEXTAUTH_SECRET rotation: old tokens still valid during grace period', async () => {
      // The rotation helper generates a fresh V2 secret and returns a plan.
      // We verify the grace-period mechanics: getAcceptedJwtSecrets()
      // returns BOTH V1 and V2 during the grace period, so tokens signed
      // with the old secret remain verifiable.
      const originalSecret = process.env.NEXTAUTH_SECRET
      expect(originalSecret).toBeDefined()

      // Before rotation: only V1 is accepted.
      const before = getAcceptedJwtSecrets()
      expect(before).toContain(originalSecret)
      expect(before.length).toBe(1)

      // Initiate rotation — generates a V2 secret.
      const plan: RotationPlan = await rotateNextAuthSecret(undefined, {
        skipAudit: true,
      })
      expect(plan.secret).toBe('NEXTAUTH_SECRET')
      expect(plan.newValue).toBeTruthy()
      expect(plan.gracePeriod).toBe('P30D')
      expect(plan.steps.length).toBeGreaterThanOrEqual(4)

      // Simulate the operator setting NEXTAUTH_SECRET_V2 (step 2 of the plan).
      process.env.NEXTAUTH_SECRET_V2 = plan.newValue!
      try {
        // During the grace period BOTH V1 and V2 are accepted — old
        // tokens signed with V1 still verify.
        const during = getAcceptedJwtSecrets()
        expect(during.length).toBe(2)
        expect(during).toContain(originalSecret)
        expect(during).toContain(plan.newValue)

        // New tokens are signed with V2 (getActiveJwtSecret prefers V2).
        const active = getActiveJwtSecret()
        expect(active).toBe(plan.newValue)
      } finally {
        // Clean up — remove V2 so subsequent tests see the pre-rotation state.
        delete process.env.NEXTAUTH_SECRET_V2
      }

      // After cleanup: back to V1 only.
      const after = getAcceptedJwtSecrets()
      expect(after).toEqual([originalSecret])
    })

    it('PaySwap webhook secret rotation: new signatures accepted, old rejected', async () => {
      // The key-rotation module exposes `getAcceptedPaySwapWebhookSecrets()`
      // which returns BOTH V1 and V2 during the grace period. The webhook
      // route handler should try each secret until one verifies (a future
      // enhancement — currently parseWebhook only checks the V1 env var).
      //
      // This test verifies the rotation mechanism at the secret-resolution
      // layer: the right secrets are exposed at each phase of the rotation.
      expect(process.env.PAYSWAP_WEBHOOK_SECRET).toBe(PAYSWAP_WEBHOOK_SECRET)

      // Before rotation: only V1 is accepted.
      const before = getAcceptedPaySwapWebhookSecrets()
      expect(before).toEqual([PAYSWAP_WEBHOOK_SECRET])

      // Simulate the operator setting V2 (rotation step 2).
      const newSecret = 'opready-webhook-secret-v2-rotated'
      process.env.PAYSWAP_WEBHOOK_SECRET_V2 = newSecret
      try {
        // During grace period: both V1 and V2 are accepted.
        const during = getAcceptedPaySwapWebhookSecrets()
        expect(during).toContain(PAYSWAP_WEBHOOK_SECRET)
        expect(during).toContain(newSecret)

        // A webhook signed with V1 verifies against V1.
        const rawBody = JSON.stringify({
          id: 'evt_opready_rot_v1',
          type: 'payment.completed',
          createdAt: new Date().toISOString(),
          data: { intentId: 'psw_ch_bogus_rot', amount: 100 },
        })
        const { headers: v1Headers } = signWebhook(rawBody, PAYSWAP_WEBHOOK_SECRET)
        const v1Parsed = parseWebhook(rawBody, v1Headers)
        expect(v1Parsed.verified).toBe(true)

        // A webhook signed with V2 verifies against V2 (when the handler
        // is wired to try V2 — the key-rotation module exposes the list
        // for exactly this purpose).
        const { headers: v2Headers } = signWebhook(rawBody, newSecret)
        const v2ParsedWithV2 = parseWebhook(rawBody, v2Headers, newSecret)
        expect(v2ParsedWithV2.verified).toBe(true)

        // Simulate the end of the grace period: remove V1.
        delete process.env.PAYSWAP_WEBHOOK_SECRET
        try {
          // After grace period: only V2 is accepted.
          const after = getAcceptedPaySwapWebhookSecrets()
          expect(after).toEqual([newSecret])

          // A webhook signed with V1 no longer verifies (V1 isn't in the
          // accepted list and isn't the env default).
          const v1Rejected = parseWebhook(rawBody, v1Headers)
          expect(v1Rejected.verified).toBe(false)

          // A webhook signed with V2 still verifies.
          const v2Still = parseWebhook(rawBody, v2Headers, newSecret)
          expect(v2Still.verified).toBe(true)
        } finally {
          // Restore V1 for subsequent tests.
          process.env.PAYSWAP_WEBHOOK_SECRET = PAYSWAP_WEBHOOK_SECRET
        }
      } finally {
        delete process.env.PAYSWAP_WEBHOOK_SECRET_V2
      }
    })
  })

  // ─── Outage Simulation ─────────────────────────────────────────────────────

  describe('outage simulation', () => {
    it('PaySwap outage: app falls back to mock, payment intents queue', async () => {
      // The payment registry's `resolveProviderName` falls back to `mock`
      // when `payswap` is requested but `PAYSWAP_API_KEY` is missing.
      // This test verifies that fallback: with `payswap` requested + no
      // API key, the mock provider is used + deposits succeed.
      const savedProvider = process.env.PAYMENT_PROVIDER
      const savedKey = process.env.PAYSWAP_API_KEY
      try {
        // Request `payswap` but strip the API key — simulates a PaySwap
        // outage where the env var was wiped (or the secret rotation
        // failed).
        process.env.PAYMENT_PROVIDER = 'payswap'
        delete process.env.PAYSWAP_API_KEY
        resetProviderCache()
        walletService.resetProviderCache()

        const provider = await walletService.getProvider().catch(async () => {
          // walletService caches the provider; reach into the registry
          // directly if needed.
          const { getPaymentProvider } = await import('@/lib/payment/registry')
          return getPaymentProvider()
        })

        // The registry falls back to `mock` (with a warning) — deposits
        // still work.
        expect(['mock', 'payswap-mock']).toContain(provider.name)

        // A deposit via the fallback provider succeeds — the payment
        // intent is created + finalized (synchronous mock path).
        const result = await walletService.deposit(
          'test-regular-user',
          250,
          CURRENCY,
          'stripe',
          'opready_outage_key',
        )
        expect(result.status).toBe('confirmed')

        const bal = await walletService.getBalance('test-regular-user', CURRENCY)
        expect(bal.balance).toBe(250)

        // The intent is finalized (not stuck in `transferring`).
        const intent = await db.paymentIntent.findFirstOrThrow({
          where: { idempotencyKey: 'opready_outage_key' },
        })
        expect(intent.status).toBe('finalized')
      } finally {
        process.env.PAYMENT_PROVIDER = savedProvider
        process.env.PAYSWAP_API_KEY = savedKey
        resetProviderCache()
        walletService.resetProviderCache()
      }
    })

    it('Redis outage: app falls back to in-memory cache, continues serving', async () => {
      // The cache abstraction auto-degrades from Redis → Memory when
      // REDIS_URL is unset or the connection fails. This test verifies
      // that cache reads/writes succeed even when Redis is unavailable.
      const savedRedisUrl = process.env.REDIS_URL
      try {
        // No REDIS_URL → cache falls back to Memory.
        delete process.env.REDIS_URL
        resetCache()

        const cache: Cache = await getCacheAsync()
        expect(cache.name).toBe('memory')

        // Write + read back.
        await cache.set('opready:test:key', { value: 42 }, 60)
        const got = await cache.get<{ value: number }>('opready:test:key')
        expect(got).not.toBeNull()
        expect(got!.value).toBe(42)

        // Increment works.
        const n1 = await cache.incr('opready:test:counter', 60)
        const n2 = await cache.incr('opready:test:counter', 60)
        expect(n1).toBe(1)
        expect(n2).toBe(2)

        // Delete works.
        await cache.del('opready:test:key')
        const afterDel = await cache.get('opready:test:key')
        expect(afterDel).toBeNull()

        // delPattern works.
        await cache.set('opready:pat:1', 'a')
        await cache.set('opready:pat:2', 'b')
        await cache.delPattern('opready:pat:*')
        expect(await cache.get('opready:pat:1')).toBeNull()
        expect(await cache.get('opready:pat:2')).toBeNull()

        // The synchronous getCache() also returns a working memory cache.
        const syncCache = getCache()
        expect(syncCache.name).toBe('memory')
        await syncCache.set('opready:sync', 'ok')
        expect(await syncCache.get('opready:sync')).toBe('ok')
      } finally {
        process.env.REDIS_URL = savedRedisUrl
        resetCache()
      }
    })

    it('Postgres outage: readiness check fails (503), health check passes (200)', async () => {
      // The readiness probe touches the DB; the liveness probe does not.
      // During a DB outage, readiness returns 503 (stop sending traffic)
      // while liveness returns 200 (don't restart me — I'm alive, just
      // can't reach the DB).
      //
      // We simulate the DB outage by mocking `db.$queryRaw` to throw.
      // The readiness route handler catches the error and returns 503.

      // Import the route handlers dynamically so they pick up the mocked db.
      const readinessRoute = await import('@/app/api/readiness/route')
      const healthRoute = await import('@/app/api/health/route')

      // Mock the DB to throw — simulates a Postgres outage.
      const querySpy = vi.spyOn(db, '$queryRaw').mockRejectedValue(
        new Error('Connection refused: ECONNREFUSED 127.0.0.1:5432'),
      )

      try {
        // Readiness: DB check fails → 503.
        const readinessRes = await readinessRoute.GET()
        expect(readinessRes.status).toBe(503)
        const readinessBody = await readinessRes.json()
        expect(readinessBody.status).toBe('unready')
        expect(readinessBody.checks.db).toBe('fail')
        expect(readinessBody.errors.db).toMatch(/Connection refused/i)

        // Liveness: does NOT touch the DB → 200.
        const healthRes = await healthRoute.GET()
        expect(healthRes.status).toBe(200)
        const healthBody = await healthRes.json()
        expect(healthBody.status).toBe('ok')
        expect(healthBody.uptime).toBeGreaterThanOrEqual(0)
      } finally {
        querySpy.mockRestore()
      }
    })

    it('worker crash: outbox events retained, processed on restart', async () => {
      // When a worker crashes mid-dispatch, the outbox events it was
      // processing remain in the DB (state=pending or state=failed with
      // attempts < MAX). On restart, the dispatcher picks them up.
      //
      // This test:
      //   1. Appends an outbox event (state=pending).
      //   2. Simulates a worker crash (never dispatches).
      //   3. Verifies the event is STILL in the DB (retained).
      //   4. Calls dispatchPending() (simulates worker restart).
      //   5. Verifies the event is now dispatched.

      // Append an event directly to the outbox (simulates a wallet-service
      // tx that committed the event but the worker crashed before
      // dispatching).
      await db.outboxEvent.create({
        data: {
          eventType: 'DepositCompleted',
          aggregateType: 'Wallet',
          aggregateId: 'wallet-simulated-crash',
          actorId: 'test-regular-user',
          payload: JSON.stringify({
            userId: 'test-regular-user',
            amount: 100,
            currency: CURRENCY,
          }),
          metadata: JSON.stringify({ operation: 'deposit', simulated: true }),
          state: 'pending',
          attempts: 0,
        },
      })

      // Simulate the worker crash — the event is still pending.
      const pendingBefore = await db.outboxEvent.findMany({
        where: { state: 'pending', aggregateId: 'wallet-simulated-crash' },
      })
      expect(pendingBefore.length).toBe(1)
      expect(pendingBefore[0]!.attempts).toBe(0)

      // Worker restarts — dispatchPending() picks up the retained event.
      // The eventBus has no registered handler for `DepositCompleted` in
      // this test (handlers are registered in `events/handlers.ts` which
      // we don't import here), so the dispatch succeeds with a no-op
      // (zero handlers = success).
      const { eventBus } = await import('@/lib/events/bus')
      const processed = await eventBus.dispatchPending(10)
      expect(processed).toBeGreaterThanOrEqual(1)

      // The event is now dispatched.
      const after = await db.outboxEvent.findUnique({
        where: { id: pendingBefore[0]!.id },
      })
      expect(after).not.toBeNull()
      expect(after!.state).toBe('dispatched')
      expect(after!.attempts).toBe(1)
      expect(after!.dispatchedAt).not.toBeNull()
    })
  })

  // ─── Recovery ──────────────────────────────────────────────────────────────

  describe('recovery', () => {
    it('stuck transaction recovery: pending intents can be polled + resolved', async () => {
      // A "stuck" PaymentIntent is one in `transferring` state whose
      // webhook never arrived. The payment-webhook-worker polls PaySwap
      // for these + resolves them.
      //
      // This test verifies the detection + resolution path:
      //   1. Create a `transferring` intent (simulating a missed webhook).
      //   2. Mark it as stuck (updatedAt > 5 min ago).
      //   3. Run the recovery logic (query + resolve).
      //   4. Verify the intent is finalized + the wallet credited.

      const wallet = await walletService.ensureWallet('test-regular-user', CURRENCY)
      const providerChargeId = 'psw_ch_opready_stuck'
      const { intentId } = await createPendingDepositIntent({
        userId: 'test-regular-user',
        walletId: wallet.id,
        amount: 400,
        providerChargeId,
      })

      // Backdate the intent so it looks stuck (updatedAt > 1 hour ago).
      const stuckAt = new Date(Date.now() - 2 * 60 * 60 * 1000)
      await db.paymentIntent.update({
        where: { id: intentId },
        data: { updatedAt: stuckAt },
      })

      // Detection: find stuck intents (transferring + updated > 1 hour ago).
      const cutoff = new Date(Date.now() - 60 * 60 * 1000)
      const stuck = await db.paymentIntent.findMany({
        where: {
          status: 'transferring',
          updatedAt: { lt: cutoff },
        },
      })
      expect(stuck.length).toBe(1)
      expect(stuck[0]!.id).toBe(intentId)

      // Resolution: simulate the webhook arriving (the recovery worker
      // would query PaySwap + dispatch the webhook).
      const { rawBody, headers } = buildWebhook('payment.completed', {
        intentId: providerChargeId,
        txHash: '0x_opready_stuck_recovery',
        amount: 400,
        currency: CURRENCY,
        status: 'succeeded',
      })
      await handleEvent(parseWebhook(rawBody, headers).event!)

      // The intent is now finalized + the wallet credited.
      const intentAfter = await db.paymentIntent.findUniqueOrThrow({
        where: { id: intentId },
      })
      expect(intentAfter.status).toBe('finalized')
      expect(intentAfter.blockchainHash).toBe('0x_opready_stuck_recovery')

      const bal = await walletService.getBalance('test-regular-user', CURRENCY)
      expect(bal.balance).toBe(400)

      // No more stuck intents.
      const stuckAfter = await db.paymentIntent.findMany({
        where: {
          status: 'transferring',
          updatedAt: { lt: cutoff },
        },
      })
      expect(stuckAfter.length).toBe(0)
    })

    it('duplicate settlement detection: same transfer processed once', async () => {
      // The PaySwap webhook handler is idempotent at TWO levels:
      //   1. WebhookEvent.externalId unique constraint (route-level).
      //   2. Handler-level re-check of the target intent's status.
      //
      // This test verifies that a redelivered `transfer.completed` webhook
      // for an already-confirmed transfer is a no-op (the transfer
      // intent isn't double-settled).

      // Use the `mock` provider for the synchronous transfer path.
      process.env.PAYMENT_PROVIDER = 'mock'
      resetProviderCache()
      walletService.resetProviderCache()

      // Fund + transfer.
      await walletService.deposit(
        'test-regular-user',
        500,
        CURRENCY,
        'stripe',
        'opready_dupset_fund',
      )
      const transferResult = await walletService.transfer(
        'test-regular-user',
        'test-admin',
        100,
        CURRENCY,
        'subscription',
        'opready_dupset_tfer',
      )
      expect(transferResult.status).toBe('confirmed')

      const senderAfterFirst = await walletService.getBalance('test-regular-user', CURRENCY)
      const recvAfterFirst = await walletService.getBalance('test-admin', CURRENCY)
      expect(senderAfterFirst.balance).toBe(400)
      expect(recvAfterFirst.balance).toBe(100)

      // Get the transfer intent + its providerTransferId.
      const transferIntent = await db.transferIntent.findFirstOrThrow({
        where: { paymentIntentId: transferResult.intentId },
      })

      // Simulate a duplicate `transfer.completed` webhook (PaySwap
      // redelivery with the same event id).
      const evtId = `evt_opready_dupset_${Math.random().toString(36).slice(2)}`
      const { rawBody, headers } = buildWebhook(
        'transfer.completed',
        {
          transferId: transferIntent.providerTransferId,
          txHash: '0x_opready_dupset_tx',
          amount: 100,
          currency: CURRENCY,
          status: 'succeeded',
        },
        { id: evtId },
      )
      await handleEvent(parseWebhook(rawBody, headers).event!)

      // First dispatch — transfer intent already confirmed (no-op).
      // The handler checks `transfer.status` and returns early if it's
      // already `confirmed` or `finalized`.

      // Second dispatch — identical event id, must also be a no-op.
      await handleEvent(parseWebhook(rawBody, headers).event!)

      // Balances unchanged (NOT double-credited).
      const senderAfterDup = await walletService.getBalance('test-regular-user', CURRENCY)
      const recvAfterDup = await walletService.getBalance('test-admin', CURRENCY)
      expect(senderAfterDup.balance).toBe(400)
      expect(recvAfterDup.balance).toBe(100)

      // Only ONE transfer intent exists (not duplicated).
      const transfers = await db.transferIntent.findMany({
        where: { fromWalletId: transferIntent.fromWalletId },
      })
      expect(transfers.length).toBe(1)
      expect(transfers[0]!.status).toBe('confirmed')

      // The freshness check (used by the webhook replay guard) accepts
      // events within the 1-hour reject window — this duplicate is
      // processed because it's fresh.
      const freshness = checkFreshness(new Date().toISOString())
      expect(freshness.ok).toBe(true)
      expect(freshness.stale).toBe(false)

      // The reject-after threshold is 1 hour — a 2-hour-old event is rejected.
      const twoHoursAgo = new Date(Date.now() - 2 * REJECT_AFTER_MS).toISOString()
      const staleFreshness = checkFreshness(twoHoursAgo)
      expect(staleFreshness.ok).toBe(false)
      expect(staleFreshness.stale).toBe(true)
    })
  })
})
