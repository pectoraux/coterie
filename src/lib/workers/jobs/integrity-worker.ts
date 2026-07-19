/**
 * integrity-worker
 *
 * Periodic data-integrity sweep. Runs every registered `IntegrityCheck` and
 * creates admin `Notification`s for any failures. Also writes an `AuditLog`
 * summary row proving the worker ran (heartbeat).
 *
 * Schedule: registered as a cron job in `WorkerRunner` (every 24h by default).
 * Job type: `integrity.run`.
 *
 * The worker NEVER throws — a check that errors is recorded as a failed
 * result inside `runAllChecks` (the wrapper catches). A failure to write
 * the notification is logged but doesn't abort the run.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { runAllChecks } from '@/lib/integrity/checks'
import { registerWorker } from '../registry'

interface IntegrityRunPayload {
  /** If true, only notify on high-severity issues (default: false — notify on any failure). */
  highSeverityOnly?: boolean
}

async function runIntegrityCheck(payload: IntegrityRunPayload): Promise<void> {
  const highSeverityOnly = payload.highSeverityOnly ?? false
  const results = await runAllChecks()

  const failed = results.filter((r) => !r.passed)
  const totalIssues = results.reduce((sum, r) => sum + r.issues.length, 0)
  const highSeverityIssues = results.reduce(
    (sum, r) => sum + r.issues.filter((i) => i.severity === 'high').length,
    0,
  )

  // Audit log — always written so admins have a heartbeat proving the worker ran.
  const outcome =
    failed.length === 0
      ? 'success'
      : highSeverityIssues > 0
        ? 'failure'
        : 'success'
  await auditLog({
    action:
      failed.length === 0
        ? 'integrity.run.success'
        : 'integrity.run.issues_found',
    entityType: 'IntegrityRun',
    entityId: `worker-${new Date().toISOString().slice(0, 16)}`,
    actorId: null,
    outcome,
    reason:
      failed.length > 0
        ? `${failed.length} check(s) failed with ${totalIssues} issue(s) (${highSeverityIssues} high severity)`
        : undefined,
    after: {
      total: results.length,
      passed: results.length - failed.length,
      failed: failed.length,
      totalIssues,
      highSeverityIssues,
      failedChecks: failed.map((f) => ({
        name: f.name,
        issueCount: f.issues.length,
        summary: f.summary,
      })),
    },
  }).catch(() => {
    /* swallow — audit logging is best-effort */
  })

  if (failed.length === 0) return

  // Notify admins of failures.
  const issuesToReport = highSeverityOnly
    ? failed
        .map((r) => ({
          ...r,
          issues: r.issues.filter((i) => i.severity === 'high'),
        }))
        .filter((r) => r.issues.length > 0)
    : failed

  if (issuesToReport.length === 0) return

  try {
    const admins = await db.user.findMany({
      where: { role: { in: ['ADMIN', 'SUPER_ADMIN', 'FINANCE'] }, status: 'active' },
      select: { id: true },
    })
    if (admins.length === 0) return

    const title =
      highSeverityIssues > 0
        ? `Integrity check: ${highSeverityIssues} high-severity issue(s) found`
        : `Integrity check: ${totalIssues} issue(s) found across ${failed.length} check(s)`

    const body = issuesToReport
      .map((r) => {
        const high = r.issues.filter((i) => i.severity === 'high').length
        const med = r.issues.filter((i) => i.severity === 'medium').length
        const low = r.issues.filter((i) => i.severity === 'low').length
        return `• ${r.name}: ${r.issues.length} issue(s) [${high} high, ${med} medium, ${low} low]`
      })
      .join('\n')

    await db.notification.createMany({
      data: admins.map((a) => ({
        userId: a.id,
        channel: 'in_app',
        type: 'integrity_check_failed',
        title,
        body,
        data: JSON.stringify({
          failedChecks: issuesToReport.map((r) => r.name),
          totalIssues,
          highSeverityIssues,
          checkedAt: new Date().toISOString(),
        }),
        state: 'pending',
      })),
    })
  } catch (err) {
    console.warn(
      '[integrity-worker] admin notification write failed (non-fatal):',
      err instanceof Error ? err.message : err,
    )
  }
}

registerWorker('integrity.run', async (payload, meta) => {
  await runIntegrityCheck((payload as IntegrityRunPayload) ?? {})
  await meta.progress(100)
})
