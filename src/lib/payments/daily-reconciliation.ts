/**
 * Daily Reconciliation Job (C9 — Payment Operations).
 *
 * `runDailyReconciliation()` iterates every wallet linked to a payment
 * provider (`providerWalletId IS NOT NULL`), calls `reconcileWallet()`
 * to compare the local ledger against the provider's canonical balance,
 * writes a summary `BalanceSnapshot` per wallet, and notifies admins of
 * any mismatches.
 *
 * Intended to be called by a daily cron job — see
 * `src/app/api/cron/reconcile/route.ts`. The function is idempotent
 * (safe to retry) and never throws (errors are captured per-wallet and
 * surfaced in the summary).
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { reconcileWallet, type ReconcileResult } from '@/lib/payment/reconciliation'

export interface DailyReconciliationSummary {
  /** When the run started. */
  startedAt: Date
  /** When the run finished. */
  finishedAt: Date
  /** Total wallets examined. */
  total: number
  /** Wallets whose app balance matched the provider. */
  matched: number
  /** Wallets whose app balance differs from the provider. */
  mismatched: number
  /** Wallets that could not be reconciled (provider error, config issue). */
  failed: number
  /** Per-wallet results (truncated to the first 200 for the summary). */
  results: Array<{
    walletId: string
    userId: string
    status: ReconcileResult['status']
    appBalance: number
    providerBalance: number
    difference: number
    jobId: string
  }>
  /** Wallets that mismatched — surfaced for admin notification. */
  mismatchedWallets: Array<{
    walletId: string
    userId: string
    appBalance: number
    providerBalance: number
    difference: number
  }>
}

export interface DailyReconciliationOptions {
  /** Override the trigger label (default: `scheduled`). */
  trigger?: 'scheduled' | 'manual' | 'worker'
  /** Actor requesting the run (admin id). */
  actorId?: string
  /** Limit the run to a single wallet (for ad-hoc runs). */
  walletId?: string
}

/**
 * Run the daily reconciliation across every provider-linked wallet.
 *
 * Flow:
 *   1. Find every `Wallet` with `providerWalletId != null`.
 *   2. For each, call `reconcileWallet()` (which writes a
 *      `BalanceSnapshot` + `ReconciliationJob` and alerts on mismatch).
 *   3. Aggregate the results into a `DailyReconciliationSummary`.
 *   4. Write an `AuditLog` entry capturing the run.
 *   5. Return the summary.
 *
 * The function NEVER throws — per-wallet errors are caught and counted
 * as `failed`. This is critical for the cron job: a single bad wallet
 * must not block reconciliation of the rest.
 */
export async function runDailyReconciliation(
  opts: DailyReconciliationOptions = {},
): Promise<DailyReconciliationSummary> {
  const startedAt = new Date()
  const trigger = opts.trigger ?? 'scheduled'

  // 1. Find every provider-linked wallet.
  const where = opts.walletId
    ? { id: opts.walletId, providerWalletId: { not: null } }
    : { providerWalletId: { not: null } }
  const wallets = await db.wallet.findMany({
    where,
    select: { id: true, userId: true, currency: true },
    orderBy: { createdAt: 'asc' },
  })

  let matched = 0
  let mismatched = 0
  let failed = 0
  const results: DailyReconciliationSummary['results'] = []
  const mismatchedWallets: DailyReconciliationSummary['mismatchedWallets'] = []

  // 2. Reconcile each wallet sequentially. Sequential (not parallel) to
  //    avoid hammering the PaySwap API with a burst of balance reads.
  for (const wallet of wallets) {
    try {
      const result = await reconcileWallet(wallet.id, {
        trigger,
        actorId: opts.actorId,
      })
      results.push({
        walletId: wallet.id,
        userId: wallet.userId,
        status: result.status,
        appBalance: result.appBalance,
        providerBalance: result.providerBalance,
        difference: result.difference,
        jobId: result.jobId,
      })
      if (result.status === 'matched') {
        matched++
      } else if (result.status === 'mismatched') {
        mismatched++
        mismatchedWallets.push({
          walletId: wallet.id,
          userId: wallet.userId,
          appBalance: result.appBalance,
          providerBalance: result.providerBalance,
          difference: result.difference,
        })
      } else {
        failed++
      }
    } catch (err) {
      // A wallet-level error (DB issue, provider outage) — record + continue.
      failed++
      results.push({
        walletId: wallet.id,
        userId: wallet.userId,
        status: 'failed',
        appBalance: 0,
        providerBalance: 0,
        difference: 0,
        jobId: '',
      })
      console.warn(
        `[daily-reconciliation] wallet ${wallet.id} failed:`,
        err instanceof Error ? err.message : err,
      )
    }
  }

  const finishedAt = new Date()
  const summary: DailyReconciliationSummary = {
    startedAt,
    finishedAt,
    total: wallets.length,
    matched,
    mismatched,
    failed,
    // Truncate the per-wallet results to keep the summary manageable
    // (the full list lives in the BalanceSnapshot + ReconciliationJob
    // tables).
    results: results.slice(0, 200),
    mismatchedWallets,
  }

  // 3. Notify admins of the run + any mismatches.
  await notifyAdmins(summary, opts.actorId)

  // 4. Audit log entry capturing the run.
  await auditLog({
    action: 'reconciliation.daily.run',
    entityType: 'Wallet',
    entityId: 'all',
    actorId: opts.actorId ?? null,
    outcome: mismatched > 0 || failed > 0 ? 'failure' : 'success',
    reason:
      mismatched > 0
        ? `Daily reconciliation found ${mismatched} mismatched wallet(s).`
        : failed > 0
          ? `Daily reconciliation failed for ${failed} wallet(s).`
          : `Daily reconciliation passed: ${matched}/${wallets.length} matched.`,
    before: {
      total: wallets.length,
      trigger,
      startedAt: startedAt.toISOString(),
    },
    after: {
      matched,
      mismatched,
      failed,
      finishedAt: finishedAt.toISOString(),
      mismatchedWalletIds: mismatchedWallets.map((w) => w.walletId),
    },
  })

  return summary
}

// ─────────────────────────────────────────────────────────────────────────────
// Admin notification
// ─────────────────────────────────────────────────────────────────────────────

async function notifyAdmins(
  summary: DailyReconciliationSummary,
  actorId?: string,
): Promise<void> {
  // Only notify on mismatch / failure — a clean run is silent.
  if (summary.mismatched === 0 && summary.failed === 0) return

  try {
    const admins = await db.user.findMany({
      where: { role: { in: ['ADMIN', 'SUPER_ADMIN', 'FINANCE'] } },
      select: { id: true },
    })
    if (admins.length === 0) return

    const title =
      summary.mismatched > 0
        ? `Daily reconciliation: ${summary.mismatched} mismatched wallet(s)`
        : `Daily reconciliation: ${summary.failed} wallet(s) failed`

    const body =
      `Daily reconciliation run completed at ${summary.finishedAt.toISOString()}.\n` +
      `Total wallets: ${summary.total}\n` +
      `Matched: ${summary.matched}\n` +
      `Mismatched: ${summary.mismatched}\n` +
      `Failed: ${summary.failed}\n` +
      (summary.mismatchedWallets.length > 0
        ? `\nMismatched wallets:\n` +
          summary.mismatchedWallets
            .slice(0, 20)
            .map(
              (w) =>
                `  - ${w.walletId} (user ${w.userId}): app=${w.appBalance}, provider=${w.providerBalance}, diff=${w.difference}`,
            )
            .join('\n')
        : '')

    await db.notification.createMany({
      data: admins.map((a) => ({
        userId: a.id,
        channel: 'in_app',
        type: 'reconciliation_daily_summary',
        title,
        body,
        data: JSON.stringify({
          startedAt: summary.startedAt.toISOString(),
          finishedAt: summary.finishedAt.toISOString(),
          total: summary.total,
          matched: summary.matched,
          mismatched: summary.mismatched,
          failed: summary.failed,
          mismatchedWalletIds: summary.mismatchedWallets.map((w) => w.walletId),
          triggerActorId: actorId ?? null,
        }),
        state: 'pending',
      })),
    })
  } catch (err) {
    // Best-effort — never fail the run on a notification write error.
    console.warn(
      '[daily-reconciliation] admin notification write failed (non-fatal):',
      err instanceof Error ? err.message : err,
    )
  }
}
