/**
 * Financial Audit Export (C9 — Payment Operations).
 *
 * `exportFinancialAudit(opts)` generates a complete audit trail of every
 * financial transaction within a date range — deposits, withdrawals,
 * transfers, fees, payouts, refunds — in CSV or JSON format.
 *
 * The export is intended for:
 *   - Regulatory audits (financial authorities requesting transaction
 *     records for a specific period).
 *   - Internal finance reviews (month-end close, reconciliation with
 *     the payment provider's settlement reports).
 *   - Tax reporting (annual summaries of platform fees collected).
 *
 * Each row includes the full audit chain: transaction ID, type, amount,
 * currency, user ID, status, timestamp, payment intent ID, ledger entry
 * ID, and blockchain hash (when available).
 *
 * Server-only.
 */

import { db } from '@/lib/db'

export interface AuditExportOptions {
  /** Inclusive lower bound (ISO 8601). */
  from: Date
  /** Inclusive upper bound (ISO 8601). */
  to: Date
  /** Output format. */
  format: 'csv' | 'json'
  /** Optional filter by user id. */
  userId?: string
  /** Optional filter by transaction type. */
  type?: string
}

export interface AuditExportRow {
  /** WalletTransaction id (the canonical transaction record). */
  transactionId: string
  /** Transaction type (deposit | withdraw | subscription | upkeep | payout | fee | reserve | escrow | refund). */
  type: string
  /** Amount moved (always positive). */
  amount: number
  /** Currency code (tUSD, tGHS, ...). */
  currency: string
  /** User who owns the wallet. */
  userId: string
  /** Wallet the transaction affected. */
  walletId: string
  /** Transaction status (pending | reserved | completed | failed | rolled_back). */
  status: string
  /** ISO 8601 timestamp. */
  timestamp: string
  /** Linked PaymentIntent id (when applicable). */
  paymentIntentId: string | null
  /** Linked LedgerEntry id (the immutable audit trail). */
  ledgerEntryId: string | null
  /** Provider's transaction hash (when available). */
  blockchainHash: string | null
  /** Human-readable description. */
  description: string | null
}

export interface AuditExportResult {
  /** The generated rows. */
  rows: AuditExportRow[]
  /** Total row count. */
  count: number
  /** Sum of all amounts (absolute) — gross volume. */
  grossVolume: number
  /** Net volume (credits - debits). */
  netVolume: number
  /** The format the export was generated in. */
  format: 'csv' | 'json'
  /** The query parameters used. */
  from: string
  to: string
  /** When the export was generated. */
  generatedAt: string
}

// ─────────────────────────────────────────────────────────────────────────────
// exportFinancialAudit
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Generate a financial audit export for the given date range.
 *
 * The export joins `WalletTransaction` with `Wallet` (for userId) and
 * optionally with `PaymentIntent` (for status + blockchainHash). Each
 * row in the export corresponds to one `WalletTransaction` row.
 *
 * The function returns the structured result; the caller (API route)
 * is responsible for serialising it as CSV or JSON.
 */
export async function exportFinancialAudit(
  opts: AuditExportOptions,
): Promise<AuditExportResult> {
  if (!(opts.from instanceof Date) || !(opts.to instanceof Date)) {
    throw new Error('exportFinancialAudit: `from` and `to` must be Date objects.')
  }
  if (opts.from > opts.to) {
    throw new Error('exportFinancialAudit: `from` must be <= `to`.')
  }

  // Build the where clause.
  const where: {
    createdAt: { gte: Date; lte: Date }
    userId?: string
    type?: string
  } = {
    createdAt: { gte: opts.from, lte: opts.to },
  }
  if (opts.userId) where.userId = opts.userId
  if (opts.type) where.type = opts.type

  // Fetch the transactions + joined wallet.
  const txns = await db.walletTransaction.findMany({
    where,
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      userId: true,
      walletId: true,
      type: true,
      amount: true,
      currency: true,
      status: true,
      description: true,
      intentId: true,
      blockchainHash: true,
      ledgerEntryId: true,
      createdAt: true,
    },
    take: 50_000, // safety cap — exports are paginated by date range
  })

  // Map to the export row shape.
  const rows: AuditExportRow[] = txns.map((t) => ({
    transactionId: t.id,
    type: t.type,
    amount: t.amount,
    currency: t.currency,
    userId: t.userId,
    walletId: t.walletId ?? '',
    status: t.status,
    timestamp: t.createdAt.toISOString(),
    paymentIntentId: t.intentId,
    ledgerEntryId: t.ledgerEntryId,
    blockchainHash: t.blockchainHash,
    description: t.description,
  }))

  // Compute summary stats.
  const grossVolume = rows.reduce((sum, r) => sum + Math.abs(r.amount), 0)
  const netVolume = rows.reduce((sum, r) => sum + r.amount, 0)

  return {
    rows,
    count: rows.length,
    grossVolume,
    netVolume,
    format: opts.format,
    from: opts.from.toISOString(),
    to: opts.to.toISOString(),
    generatedAt: new Date().toISOString(),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Serializers
// ─────────────────────────────────────────────────────────────────────────────

const CSV_COLUMNS: Array<keyof AuditExportRow> = [
  'transactionId',
  'type',
  'amount',
  'currency',
  'userId',
  'walletId',
  'status',
  'timestamp',
  'paymentIntentId',
  'ledgerEntryId',
  'blockchainHash',
  'description',
]

/**
 * Serialize an `AuditExportResult` to a CSV string. The first row is the
 * column header. Amounts are emitted as raw numbers (no currency symbol).
 * Fields containing commas, quotes, or newlines are RFC 4180-quoted.
 */
export function toCsv(result: AuditExportResult): string {
  const header = CSV_COLUMNS.join(',')
  const lines = [header]
  for (const row of result.rows) {
    const cells = CSV_COLUMNS.map((col) => {
      const v = row[col]
      if (v === null || v === undefined) return ''
      const s = String(v)
      // RFC 4180 quoting: fields containing ", \n, \r, or leading/trailing
      // spaces must be wrapped in double quotes (and internal " doubled).
      if (/[",\n\r]/.test(s) || s !== s.trim()) {
        return `"${s.replace(/"/g, '""')}"`
      }
      return s
    })
    lines.push(cells.join(','))
  }
  return lines.join('\n')
}

/**
 * Serialize an `AuditExportResult` to a JSON string (pretty-printed).
 */
export function toJson(result: AuditExportResult): string {
  return JSON.stringify(result, null, 2)
}
