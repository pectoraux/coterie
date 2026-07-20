/**
 * Reconciliation service — compares the app's local ledger balance against
 * the provider's canonical balance and records snapshots / alerts on drift.
 *
 * The app's ledger (`Wallet.balance` + `Wallet.lockedBalance` + the
 * immutable `LedgerEntry` stream) is the SOURCE OF TRUTH for business
 * logic. The provider's balance (read via `PaySwapClient.getBalance`) is
 * the SOURCE OF TRUTH for execution (what actually happened on-chain).
 * These two SHOULD agree; when they don't, a reconciliation job surfaces
 * the drift so finance / support can investigate (missed webhook, partial
 * provider outage, manual adjustment, …).
 *
 * Flow:
 *   1. Read the local Wallet (balance + lockedBalance).
 *   2. Create a `ReconciliationJob` row (status='running').
 *   3. Read the provider balance via `PaySwapWalletProvider.getPaySwapBalance`.
 *   4. Compute `appBalance = wallet.balance + wallet.lockedBalance` vs
 *      `providerBalance = provider.balance + provider.lockedBalance`.
 *   5. If `|difference| > 0.01`:
 *        - mark the job + snapshot `mismatched`
 *        - write a `BalanceSnapshot` row
 *        - create an admin `Notification` (type='reconciliation_mismatch')
 *        - write an `AuditLog` entry
 *      else mark `matched`.
 *   6. Update `Wallet.lastSyncedAt`.
 *
 * Graceful: if PaySwap is not configured (env missing) or the wallet isn't
 * linked, the job is marked `failed` with a clear error and no alert is
 * raised (this is a config issue, not a drift issue).
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { isPaySwapConfigured, paySwapWalletProvider } from './providers/payswap'

/** Tolerance for floating-point drift (in token units). */
const MISMATCH_TOLERANCE = 0.01

export interface ReconcileOptions {
  /** Origin of the reconciliation request (audit trail). */
  trigger?: 'manual' | 'webhook' | 'worker' | 'scheduled'
  /** Actor requesting the reconciliation (admin id). */
  actorId?: string
}

export interface ReconcileResult {
  jobId: string
  walletId: string
  status: 'matched' | 'mismatched' | 'failed'
  appBalance: number
  providerBalance: number
  difference: number
}

/**
 * Reconcile a single wallet: compare the local ledger against PaySwap's
 * canonical balance, write a `BalanceSnapshot` + `ReconciliationJob`, and
 * alert on drift.
 */
export async function reconcileWallet(
  walletId: string,
  opts: ReconcileOptions = {},
): Promise<ReconcileResult> {
  const wallet = await db.wallet.findUnique({ where: { id: walletId } })
  if (!wallet) {
    throw new Error(`reconcileWallet: wallet ${walletId} not found`)
  }

  const trigger = opts.trigger ?? 'manual'

  // Create the job in `running` state.
  const job = await db.reconciliationJob.create({
    data: {
      walletId: wallet.id,
      status: 'running',
      startedAt: new Date(),
    },
  })

  // If the wallet isn't linked to PaySwap, fail fast with a clear reason.
  if (!wallet.providerWalletId) {
    await db.reconciliationJob.update({
      where: { id: job.id },
      data: {
        status: 'failed',
        completedAt: new Date(),
        error: 'Wallet is not linked to a payment provider.',
      },
    })
    return {
      jobId: job.id,
      walletId: wallet.id,
      status: 'failed',
      appBalance: wallet.balance + wallet.lockedBalance,
      providerBalance: 0,
      difference: wallet.balance + wallet.lockedBalance,
    }
  }

  // If PaySwap isn't configured, skip with a debug log (config issue, not drift).
  if (!isPaySwapConfigured()) {
    console.debug(
      `[reconciliation] PaySwap not configured — skipping wallet ${wallet.id}`,
    )
    await db.reconciliationJob.update({
      where: { id: job.id },
      data: {
        status: 'failed',
        completedAt: new Date(),
        error: 'PaySwap not configured (env missing).',
      },
    })
    return {
      jobId: job.id,
      walletId: wallet.id,
      status: 'failed',
      appBalance: wallet.balance + wallet.lockedBalance,
      providerBalance: 0,
      difference: wallet.balance + wallet.lockedBalance,
    }
  }

  // Read the provider balance.
  let providerBalance: number
  try {
    const res = await paySwapWalletProvider.getPaySwapBalance(wallet.id)
    providerBalance = res.balance + res.lockedBalance
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.warn(
      `[reconciliation] provider balance read failed for wallet ${wallet.id}: ${message}`,
    )
    await db.reconciliationJob.update({
      where: { id: job.id },
      data: {
        status: 'failed',
        completedAt: new Date(),
        error: `Provider balance read failed: ${message}`.slice(0, 2000),
      },
    })
    return {
      jobId: job.id,
      walletId: wallet.id,
      status: 'failed',
      appBalance: wallet.balance + wallet.lockedBalance,
      providerBalance: 0,
      difference: wallet.balance + wallet.lockedBalance,
    }
  }

  const appBalance = wallet.balance + wallet.lockedBalance
  const difference = Math.round((appBalance - providerBalance) * 1e8) / 1e8
  const matched = Math.abs(difference) <= MISMATCH_TOLERANCE
  const status: 'matched' | 'mismatched' = matched ? 'matched' : 'mismatched'

  // Write the snapshot + finalize the job in one tx.
  await db.$transaction(async (tx) => {
    await tx.balanceSnapshot.create({
      data: {
        walletId: wallet.id,
        appBalance,
        providerBalance,
        difference,
        status,
        snapshotAt: new Date(),
      },
    })
    await tx.reconciliationJob.update({
      where: { id: job.id },
      data: {
        status,
        appBalance,
        providerBalance,
        difference,
        completedAt: new Date(),
      },
    })
    await tx.wallet.update({
      where: { id: wallet.id },
      data: { lastSyncedAt: new Date() },
    })
  })

  if (!matched) {
    // Alert: in-app notification to admins + audit log.
    await alertMismatch(wallet, appBalance, providerBalance, difference, job.id, trigger, opts.actorId)
  }

  return {
    jobId: job.id,
    walletId: wallet.id,
    status,
    appBalance,
    providerBalance,
    difference,
  }
}

/**
 * Reconcile every wallet linked to PaySwap. Used by the reconciliation
 * worker (runs on a schedule). Returns a summary.
 */
export async function reconcileAllWallets(
  opts: ReconcileOptions = {},
): Promise<{
  total: number
  matched: number
  mismatched: number
  failed: number
}> {
  if (!isPaySwapConfigured()) {
    console.debug('[reconciliation] PaySwap not configured — reconcileAllWallets is a no-op.')
    return { total: 0, matched: 0, mismatched: 0, failed: 0 }
  }
  const wallets = await db.wallet.findMany({
    where: { providerWalletId: { not: null } },
    select: { id: true },
  })
  let matched = 0
  let mismatched = 0
  let failed = 0
  for (const w of wallets) {
    try {
      const res = await reconcileWallet(w.id, { ...opts, trigger: opts.trigger ?? 'worker' })
      if (res.status === 'matched') matched++
      else if (res.status === 'mismatched') mismatched++
      else failed++
    } catch (err) {
      failed++
      console.warn(
        `[reconciliation] wallet ${w.id} failed:`,
        err instanceof Error ? err.message : err,
      )
    }
  }
  return { total: wallets.length, matched, mismatched, failed }
}

// ─────────────────────────────────────────────────────────────────────────────
// Admin views
// ─────────────────────────────────────────────────────────────────────────────

export interface ReconciliationJobListFilter {
  walletId?: string
  status?: string
  limit?: number
  cursor?: string
}

export interface ReconciliationJobListResult {
  items: Array<{
    id: string
    walletId: string | null
    status: string
    appBalance: number | null
    providerBalance: number | null
    difference: number | null
    startedAt: Date | null
    completedAt: Date | null
    error: string | null
    createdAt: Date
  }>
  nextCursor: string | null
  hasMore: boolean
}

/** List reconciliation jobs for the admin UI. Newest first. */
export async function getReconciliationJobs(
  filter: ReconciliationJobListFilter = {},
): Promise<ReconciliationJobListResult> {
  const where: {
    walletId?: string
    status?: string
  } = {}
  if (filter.walletId) where.walletId = filter.walletId
  if (filter.status) where.status = filter.status
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200)
  const items = await db.reconciliationJob.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: limit + 1,
    ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
    select: {
      id: true,
      walletId: true,
      status: true,
      appBalance: true,
      providerBalance: true,
      difference: true,
      startedAt: true,
      completedAt: true,
      error: true,
      createdAt: true,
    },
  })
  const hasMore = items.length > limit
  const slice = hasMore ? items.slice(0, limit) : items
  const nextCursor = hasMore ? slice[slice.length - 1].id : null
  return { items: slice, nextCursor, hasMore }
}

// ─────────────────────────────────────────────────────────────────────────────
// Mismatch alerting
// ─────────────────────────────────────────────────────────────────────────────

async function alertMismatch(
  wallet: { id: string; userId: string; currency: string },
  appBalance: number,
  providerBalance: number,
  difference: number,
  jobId: string,
  trigger: string,
  actorId?: string,
): Promise<void> {
  const title = 'Wallet balance mismatch detected'
  const body =
    `Wallet ${wallet.id} (user ${wallet.userId}) shows a balance mismatch: ` +
    `app=${appBalance} ${wallet.currency}, provider=${providerBalance} ${wallet.currency}, ` +
    `difference=${difference}. Reconciliation job ${jobId}.`

  // Find admins (role ADMIN / SUPER_ADMIN / FINANCE) to notify.
  try {
    const admins = await db.user.findMany({
      where: { role: { in: ['ADMIN', 'SUPER_ADMIN', 'FINANCE'] } },
      select: { id: true },
    })
    if (admins.length > 0) {
      await db.notification.createMany({
        data: admins.map((a) => ({
          userId: a.id,
          channel: 'in_app',
          type: 'reconciliation_mismatch',
          title,
          body,
          data: JSON.stringify({
            walletId: wallet.id,
            jobId,
            appBalance,
            providerBalance,
            difference,
            trigger,
          }),
          state: 'pending',
        })),
      })
    }
  } catch (err) {
    console.warn(
      '[reconciliation] admin notification write failed (non-fatal):',
      err instanceof Error ? err.message : err,
    )
  }

  // Audit log — never throws (auditLog swallows internally).
  await auditLog({
    action: 'wallet.reconciliation.mismatch',
    entityType: 'Wallet',
    entityId: wallet.id,
    actorId: actorId ?? null,
    before: { appBalance, providerBalance, difference },
    after: { jobId, status: 'mismatched', trigger },
    outcome: 'failure',
    reason: body,
  })
}
