/**
 * Admin Financial Audit Export API (C9 — Payment Operations).
 *
 * GET /api/admin/audit-export?from=2026-01-01&to=2026-02-01&format=csv
 *   Generates a financial audit export for the given date range and
 *   returns it as a downloadable file (CSV or JSON).
 *
 *   Query params:
 *     - from   (required) — ISO 8601 start date (inclusive).
 *     - to     (required) — ISO 8601 end date (inclusive).
 *     - format (optional) — `csv` (default) or `json`.
 *     - userId (optional) — filter by user id.
 *     - type   (optional) — filter by transaction type
 *       (deposit | withdraw | subscription | upkeep | payout | fee |
 *       reserve | escrow | refund).
 *
 *   Admin-only (requires `admin.audit.view` permission).
 *
 *   The response is a file download with the appropriate Content-Type
 *   + Content-Disposition headers. The filename includes the date range
 *   + format: `coterie-audit-YYYYMMDD-YYYYMMDD.csv`.
 */

import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import {
  exportFinancialAudit,
  toCsv,
  toJson,
} from '@/lib/payments/audit-export'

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
  const fromStr = url.searchParams.get('from')
  const toStr = url.searchParams.get('to')
  const format = (url.searchParams.get('format') ?? 'csv').toLowerCase() as
    | 'csv'
    | 'json'
  const userId = url.searchParams.get('userId') ?? undefined
  const type = url.searchParams.get('type') ?? undefined

  // Validate required params.
  if (!fromStr || !toStr) {
    return NextResponse.json(
      {
        error: 'Missing required query parameters: `from` and `to` (ISO 8601 dates).',
      },
      { status: 400 },
    )
  }

  const from = new Date(fromStr)
  const to = new Date(toStr)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return NextResponse.json(
      { error: 'Invalid date format — use ISO 8601 (e.g. 2026-01-01).' },
      { status: 400 },
    )
  }
  if (from > to) {
    return NextResponse.json(
      { error: '`from` must be <= `to`.' },
      { status: 400 },
    )
  }

  if (format !== 'csv' && format !== 'json') {
    return NextResponse.json(
      { error: `Invalid format '${format}' — use 'csv' or 'json'.` },
      { status: 400 },
    )
  }

  try {
    const result = await exportFinancialAudit({
      from,
      to,
      format,
      userId,
      type,
    })

    const body = format === 'csv' ? toCsv(result) : toJson(result)

    // Filename: coterie-audit-YYYYMMDD-YYYYMMDD.{ext}
    const fromPart = from.toISOString().slice(0, 10).replace(/-/g, '')
    const toPart = to.toISOString().slice(0, 10).replace(/-/g, '')
    const filename = `coterie-audit-${fromPart}-${toPart}.${format}`

    const contentType =
      format === 'csv'
        ? 'text/csv; charset=utf-8'
        : 'application/json; charset=utf-8'

    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${filename}"`,
        'X-Audit-Export-Count': String(result.count),
        'X-Audit-Export-Gross-Volume': String(result.grossVolume),
        'X-Audit-Export-Net-Volume': String(result.netVolume),
        'X-Audit-Actor-Id': actor.id,
      },
    })
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Audit export failed' },
      { status: 500 },
    )
  }
}
