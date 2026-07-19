/**
 * reconciliation-worker
 *
 * Runs `reconcileAllWallets` periodically — for every wallet with a
 * `providerWalletId`, queries the payment provider's balance and
 * compares it against the app-side ledger balance. Mismatches are
 * flagged via a `ReconciliationJob` row + an audit log entry.
 *
 * Job type: `reconciliation.run`.
 *
 * Cron schedule: every 15 minutes.
 *
 * Server-only.
 */

import { reconcileAllWallets, reconcileWallet } from '@/lib/payment/reconciliation'
import { auditLog } from '@/lib/audit'
import { registerWorker } from '../registry'

interface ReconciliationRunPayload {
  /** Restrict to a single wallet id. */
  walletId?: string
}

async function runReconciliation(payload: ReconciliationRunPayload): Promise<void> {
  try {
    if (payload.walletId) {
      const result = await reconcileWallet(payload.walletId, { trigger: 'worker' })
      auditLog({
        action:
          result.status === 'mismatched'
            ? 'reconciliation.run.mismatch'
            : 'reconciliation.run.success',
        entityType: 'ReconciliationJob',
        entityId: result.jobId,
        actorId: null,
        outcome: result.status === 'mismatched' ? 'failure' : 'success',
        reason:
          result.status === 'mismatched'
            ? `wallet ${payload.walletId} mismatched`
            : undefined,
        after: result,
      }).catch(() => {
        /* swallow */
      })
      return
    }
    const result = await reconcileAllWallets({ trigger: 'worker' })

    // Always emit an audit row — even if matched — so admins have a
    // heartbeat proving the worker ran.
    auditLog({
      action:
        result.mismatched > 0
          ? 'reconciliation.run.mismatch'
          : 'reconciliation.run.success',
      entityType: 'ReconciliationJob',
      entityId: `worker-${new Date().toISOString().slice(0, 16)}`,
      actorId: null,
      outcome: result.mismatched > 0 ? 'failure' : 'success',
      reason: result.mismatched > 0 ? `${result.mismatched} wallet(s) mismatched` : undefined,
      after: result,
    }).catch(() => {
      /* swallow */
    })

    if (result.mismatched > 0) {
      // Emit a high-severity audit entry as well — admins will see this
      // in the audit log filters.
      auditLog({
        action: 'reconciliation.alert.mismatch',
        entityType: 'Wallet',
        entityId: 'batch',
        actorId: null,
        outcome: 'failure',
        reason: `${result.mismatched} wallet(s) mismatched out of ${result.total}`,
        after: result,
      }).catch(() => {
        /* swallow */
      })
    }
  } catch (err: any) {
    auditLog({
      action: 'reconciliation.run.error',
      entityType: 'ReconciliationJob',
      entityId: `worker-${new Date().toISOString().slice(0, 16)}`,
      actorId: null,
      outcome: 'failure',
      reason: err?.message ?? String(err),
    }).catch(() => {
      /* swallow */
    })
  }
}

registerWorker('reconciliation.run', async (payload) => {
  await runReconciliation((payload as ReconciliationRunPayload) ?? {})
})
