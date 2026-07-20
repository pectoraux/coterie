/**
 * Admin integrity-check API (A7).
 *
 * GET /api/admin/integrity
 *   Runs every registered integrity check and returns all results.
 *   Admin-only (requires `admin.audit.view` permission).
 *
 * GET /api/admin/integrity?check=wallet_balance
 *   Runs a single integrity check by name and returns its result.
 *   Admin-only.
 *
 * The checks are read-only (no mutations) — safe to run on a live database.
 * Results include the check name, pass/fail status, and a list of issues with
 * severity (low / medium / high) so admins can triage.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { runAllChecks, runCheck, listChecks } from '@/lib/integrity/checks'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  let actor
  try {
    actor = await requirePermission('admin.audit.view')
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Forbidden' },
      { status },
    )
  }

  const url = new URL(req.url)
  const checkName = url.searchParams.get('check')

  try {
    // Single-check mode.
    if (checkName) {
      const result = await runCheck(checkName)
      return NextResponse.json({
        actorId: actor.id,
        check: result,
        availableChecks: listChecks(),
      })
    }

    // All-checks mode.
    const results = await runAllChecks()
    const passed = results.filter((r) => r.passed).length
    const failed = results.length - passed
    const totalIssues = results.reduce(
      (sum, r) => sum + r.issues.length,
      0,
    )
    const highSeverityIssues = results.reduce(
      (sum, r) => sum + r.issues.filter((i) => i.severity === 'high').length,
      0,
    )

    return NextResponse.json({
      actorId: actor.id,
      checkedAt: new Date().toISOString(),
      summary: {
        total: results.length,
        passed,
        failed,
        totalIssues,
        highSeverityIssues,
      },
      results,
      availableChecks: listChecks(),
    })
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Integrity check failed' },
      { status: 500 },
    )
  }
}
